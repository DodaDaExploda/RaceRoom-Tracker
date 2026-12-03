import { chooseAnnouncementAction } from './announcements';
import {
  deleteEmptyRaces,
  getGuildSettings,
  getLatestAnnouncementPostNumber,
  getRace,
  getRacePost,
  getTrackedAnnouncement,
  insertAnnouncementPost,
  listAnnouncementChannels,
  listGuilds,
  listRaceChannels,
  listRaceParticipants,
  listRacePosts,
  listReleaseChannels,
  touchTrackedAnnouncement,
  upsertRacePost,
  upsertTrackedAnnouncement,
} from './db';
import type { RaceParticipantRow, RaceRow } from './db';
import { requireEnvValue } from './env';
import { buildPbEmbed, buildPluginReleaseEmbed, buildRaceEmbed } from './embed';
import type {
  Env,
  GuildSettings,
  PbEmbedData,
  PluginReleaseNotes,
  RaceEmbedData,
} from './types';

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

export interface PluginReleasePostResult {
  /** Messages posted successfully across all servers. */
  posted: number;
  /** Servers with no release or announcement channel configured. */
  skippedGuilds: number;
}

/**
 * Announce a new plugin version to every known server. Uses the dedicated
 * plugin update channels, falling back to the announcement channels when none
 * are configured. Never throws; the caller decides whether the release can be
 * marked as announced.
 */
export async function announcePluginRelease(
  env: Env,
  release: PluginReleaseNotes,
): Promise<PluginReleasePostResult> {
  const guilds = await listGuilds(env.DB);
  const body = JSON.stringify({ embeds: [buildPluginReleaseEmbed(release)] });
  let posted = 0;
  let skippedGuilds = 0;

  for (const guildId of guilds) {
    try {
      const releaseChannels = await listReleaseChannels(env.DB, guildId);
      const channels =
        releaseChannels.length > 0
          ? releaseChannels
          : await listAnnouncementChannels(env.DB, guildId);

      if (channels.length === 0) {
        skippedGuilds++;
        continue;
      }

      for (const channelId of channels) {
        const path = `/channels/${encodeURIComponent(channelId)}/messages`;
        const result = await sendDiscordMessage(env, path, 'POST', body);
        if (result.ok) posted++;
      }
    } catch (error) {
      console.error(`Failed to announce plugin release in guild ${guildId}`, error);
    }
  }

  return { posted, skippedGuilds };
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

    await postNewAnnouncement(env, data, channelId, body, tracked?.message_id);
  } catch (error) {
    console.error(`Failed to announce PB in channel ${channelId}`, error);
  }
}

async function postNewAnnouncement(
  env: Env,
  data: PbEmbedData,
  channelId: string,
  body: string,
  previousMessageId?: string,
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

  if (previousMessageId && previousMessageId !== result.messageId) {
    await deleteDiscordMessage(env, channelId, previousMessageId);
  }
}

/**
 * Post or edit the consolidated race embed in every race channel. Race
 * channels fall back to the PB announcement channels when none are configured.
 * The same message is edited as more connected members upload their result.
 */
export async function refreshRacePosts(env: Env, raceId: number): Promise<void> {
  try {
    const race = await getRace(env.DB, raceId);
    if (!race) return;

    const participants = await listRaceParticipants(env.DB, raceId);
    const raceChannels = await listRaceChannels(env.DB, race.guild_id);
    const channels =
      raceChannels.length > 0
        ? raceChannels
        : await listAnnouncementChannels(env.DB, race.guild_id);

    if (channels.length === 0) {
      console.log('No race or announcement channels configured for guild', race.guild_id);
      return;
    }

    const body = JSON.stringify({ embeds: [buildRaceEmbed(toRaceEmbedData(race, participants))] });

    for (const channelId of channels) {
      await publishRaceInChannel(env, race, channelId, body);
    }
  } catch (error) {
    console.error('Failed to publish race result', error);
  }
}

async function publishRaceInChannel(
  env: Env,
  race: RaceRow,
  channelId: string,
  body: string,
): Promise<void> {
  try {
    const tracked = await getRacePost(env.DB, race.id, channelId);

    if (tracked) {
      const path = `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(tracked.message_id)}`;
      const result = await sendDiscordMessage(env, path, 'PATCH', body);
      if (result.ok) {
        await upsertRacePost(env.DB, {
          ...tracked,
          updated_at: new Date().toISOString(),
        });
        return;
      }

      if (result.status !== 404) {
        console.error(
          `Could not edit race post in channel ${channelId} (${result.status}); leaving it in place.`,
        );
        return;
      }

      // The message was deleted in Discord; fall through and post a new one.
    }

    const posted = await sendDiscordMessage(
      env,
      `/channels/${encodeURIComponent(channelId)}/messages`,
      'POST',
      body,
    );
    if (!posted.ok || !posted.messageId) {
      console.error(
        `Discord race post failed for channel ${channelId}: ` +
          `status=${posted.status} messageId=${posted.messageId ?? 'missing'}`,
      );
      return;
    }

    await upsertRacePost(env.DB, {
      race_id: race.id,
      guild_id: race.guild_id,
      channel_id: channelId,
      message_id: posted.messageId,
      updated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error(`Failed to publish race in channel ${channelId}`, error);
  }
}

function toRaceEmbedData(race: RaceRow, rows: RaceParticipantRow[]): RaceEmbedData {
  const participants = rows.map((row) => ({
    name: firstReadable(row.display_name, row.player_name, 'Unknown driver'),
    carName: firstReadable(row.car_name, 'Unknown car'),
    carClassName: row.car_class_name ?? null,
    startPosition: row.start_position,
    finishPosition: row.finish_position,
    finishStatus: firstReadable(row.finish_status, 'Unknown'),
    bestLapMs: row.best_lap_ms,
    totalTimeMs: row.total_time_ms,
    incidentPoints: row.incident_points,
    maxIncidentPoints: row.max_incident_points,
  }));

  return {
    guildId: race.guild_id,
    raceId: race.id,
    gameMode: race.game_mode,
    trackName: race.track_name ?? '',
    layoutName: race.layout_name ?? '',
    sessionLaps: race.session_laps,
    startedAt: race.started_at,
    participantCount: Math.max(race.participant_count, participants.length),
    participants,
  };
}

function firstReadable(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed && !/^unknown\b/i.test(trimmed)) return trimmed;
  }
  return 'Unknown';
}

/**
 * Best-effort privacy cleanup after /forgetme. Races with other participants
 * are re-rendered without the deleted user; races with no participants left
 * have their bot messages removed.
 */
export async function cleanupRacesAfterForget(env: Env, raceIds: number[]): Promise<void> {
  for (const raceId of raceIds) {
    try {
      const remaining = await listRaceParticipants(env.DB, raceId);
      if (remaining.length > 0) {
        await refreshRacePosts(env, raceId);
        continue;
      }

      const posts = await listRacePosts(env.DB, raceId);
      for (const post of posts) {
        await deleteDiscordMessage(env, post.channel_id, post.message_id);
      }
      await deleteEmptyRaces(env.DB, [raceId]);
    } catch (error) {
      console.error(`Failed to clean up race ${raceId}`, error);
    }
  }
}

async function deleteDiscordMessage(
  env: Env,
  channelId: string,
  messageId: string,
): Promise<void> {
  try {
    const path = `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`;
    await discordApi(env, path, { method: 'DELETE' });
  } catch (error) {
    console.error(`Failed to delete race message ${messageId}`, error);
  }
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
