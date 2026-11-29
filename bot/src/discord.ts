import { listAnnouncementChannels } from './db';
import { requireEnvValue } from './env';
import { buildPbEmbed } from './embed';
import type { Env, PbEmbedData } from './types';

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const MAX_RETRY_DELAY_MS = 5_000;

export async function discordApi(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  const token = requireEnvValue(env.DISCORD_BOT_TOKEN, 'DISCORD_BOT_TOKEN');
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bot ${token}`);
  headers.set('Content-Type', 'application/json');

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return fetch(`${DISCORD_API_BASE}${normalizedPath}`, { ...init, headers });
}

/** Post a PB embed to every configured announcement channel. Never throws. */
export async function postPbEmbed(env: Env, data: PbEmbedData): Promise<void> {
  try {
    const channels = await listAnnouncementChannels(env.DB, data.guildId);
    if (channels.length === 0) {
      console.log('No announcement channels configured for guild', data.guildId);
      return;
    }

    const body = JSON.stringify({ embeds: [buildPbEmbed(data)] });
    const results = await Promise.allSettled(
      channels.map((channelId) => postEmbedToChannel(env, channelId, body)),
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('Failed to post PB embed', result.reason);
      }
    }
  } catch (error) {
    console.error('Failed to post PB embed', error);
  }
}

async function postEmbedToChannel(env: Env, channelId: string, body: string): Promise<void> {
  const path = `/channels/${encodeURIComponent(channelId)}/messages`;
  let response = await discordApi(env, path, { method: 'POST', body });

  if (response.status === 429) {
    const retryAfterMs = await readRetryAfterMs(response);
    if (retryAfterMs !== null) {
      await delay(retryAfterMs);
      response = await discordApi(env, path, { method: 'POST', body });
    }
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    console.error(
      `Discord message post failed for channel ${channelId}: ` +
        `${response.status} ${response.statusText} | response=${text} | request=${body}`,
    );
  }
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
