import { chooseAnnouncementAction } from './announcements';
import {
  getGuildSettings,
  getLatestAnnouncementPostNumber,
  getTrackedAnnouncement,
  insertAnnouncementPost,
  listAnnouncementChannels,
  touchTrackedAnnouncement,
  upsertTrackedAnnouncement,
} from './db';
import { requireEnvValue } from './env';
import { buildPbEmbed } from './embed';
import type { Env, GuildSettings, PbEmbedData } from './types';

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const MAX_RETRY_DELAY_MS = 5_000;

interface DiscordMessageResult {
  ok: boolean;
  status: number;
  messageId?: string;
}

export async function discordApi(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  const token = requireEnvValue(env.DISCORD_BOT_TOKEN, 'DISCORD_BOT_TOKEN');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bot ${token}`);
  headers.set('Content-Type', 'application/json');

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return fetch(`${DISCORD_API_BASE}${normalizedPath}`, { ...init, headers });
}

/**
 * Announce a PB to every configured channel. Each channel independently decides
 * whether to edit the tracked message or post a new one. Never throws.
 */
export async function postPbEmbed(env: Env, data: PbEmbedData): Promise<void> {
  try {
    const channels = await listAnnouncementChannels(env.DB, data.guildId);
    if (channels.length === 0) {
      console.log('No announcement channels configured for guild', data.guildId);
      return;
    }

    const settings = await getGuildSettings(env.DB, data.guildId);
    const body = JSON.stringify({ embeds: [buildPbEmbed(data)] });

    for (const channelId of channels) {
      await announceInChannel(env, data, channelId, body, settings);
    }
  } catch (error) {
    console.error('Failed to announce PB', error);
  }
}

async function announceInChannel(
  env: Env,
  data: PbEmbedData,
  channelId: string,
  body: string,
  settings: GuildSettings,
): Promise<void> {
  try {
    const tracked = await getTrackedAnnouncement(
      env.DB,
      data.guildId,
      channelId,
      data.discordUserId,
      data.trackId,
      data.layoutId,
      data.carId,
    );

    if (tracked) {
      const currentPostNumber = await getLatestAnnouncementPostNumber(
        env.DB,
        data.guildId,
        channelId,
      );
      const action = chooseAnnouncementAction(settings, tracked, currentPostNumber);

      if (action === 'edit') {
        const path = `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(tracked.message_id)}`;
        const result = await sendDiscordMessage(env, path, 'PATCH', body);
        if (result.ok) {
          await touchTrackedAnnouncement(
            env.DB,
            data.guildId,
            channelId,
            data.discordUserId,
            data.trackId,
            data.layoutId,
            data.carId,
            data.lapId,
          );
          return;
        }
        console.error(
          `Could not edit announcement in channel ${channelId} (${result.status}); posting a new message.`,
        );
      }
    }

    await postNewAnnouncement(env, data, channelId, body);
  } catch (error) {
    console.error(`Failed to announce PB in channel ${channelId}`, error);
  }
}

async function postNewAnnouncement(
  env: Env,
  data: PbEmbedData,
  channelId: string,
  body: string,
): Promise<void> {
  const path = `/channels/${encodeURIComponent(channelId)}/messages`;
  const result = await sendDiscordMessage(env, path, 'POST', body);
  if (!result.ok || !result.messageId) {
    console.error(
      `Discord announcement post failed for channel ${channelId}: ` +
        `status=${result.status} messageId=${result.messageId ?? 'missing'}`,
    );
    return;
  }

  const postNumber = await insertAnnouncementPost(env.DB, {
    guildId: data.guildId,
    channelId,
    discordUserId: data.discordUserId,
    trackId: data.trackId,
    layoutId: data.layoutId,
    carId: data.carId,
    messageId: result.messageId,
    lapId: data.lapId,
  });

  await upsertTrackedAnnouncement(env.DB, {
    guild_id: data.guildId,
    channel_id: channelId,
    discord_user_id: data.discordUserId,
    track_id: data.trackId,
    layout_id: data.layoutId,
    car_id: data.carId,
    message_id: result.messageId,
    post_number: postNumber,
    lap_id: data.lapId,
    updated_at: null,
  });
}

async function sendDiscordMessage(
  env: Env,
  path: string,
  method: 'POST' | 'PATCH',
  body: string,
): Promise<DiscordMessageResult> {
  let response = await discordApi(env, path, { method, body });

  if (response.status === 429) {
    const retryAfterMs = await readRetryAfterMs(response);
    if (retryAfterMs !== null) {
      await delay(retryAfterMs);
      response = await discordApi(env, path, { method, body });
    }
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    console.error(
      `Discord message ${method} failed for ${path}: ` +
        `${response.status} ${response.statusText} | response=${text}`,
    );
    return { ok: false, status: response.status };
  }

  let messageId: string | undefined;
  try {
    const payload = (await response.json()) as { id?: unknown };
    if (typeof payload.id === 'string') messageId = payload.id;
  } catch {
    // EDIT responses are not needed; POST responses need id for tracking.
  }

  return { ok: true, status: response.status, messageId };
}

async function readRetryAfterMs(response: Response): Promise<number | null> {
  let seconds: number | undefined;

  try {
    const payload = (await response.json()) as { retry_after?: number | string };
    seconds = Number(payload.retry_after);
  } catch {
    const header = response.headers.get('retry-after');
    seconds = header === null ? Number.NaN : Number(header);
  }

  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(Math.ceil(seconds * 1_000), MAX_RETRY_DELAY_MS);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
