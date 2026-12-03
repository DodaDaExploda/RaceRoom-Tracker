import { hasAnnouncedPluginRelease, markPluginReleaseAnnounced } from './db';
import { announcePluginRelease, refreshRacePosts } from './discord';
import { errorResponse, jsonResponse } from './http';
import { PLUGIN_RELEASE, isValidPluginRelease } from './pluginRelease';
import type { Env } from './types';

const MAX_RACES_PER_CALL = 50;

function readBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index++) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

function isAuthorized(request: Request, env: Env): boolean {
  const token = readBearerToken(request);
  const expected = env.DISCORD_BOT_TOKEN?.trim();
  return Boolean(token && expected && safeEqual(token, expected));
}

/**
 * POST /admin/races/rerender
 *
 * Re-renders the consolidated race message for the given race ids using the
 * data already stored in D1. Authenticated with the Discord bot token, which is
 * already a Worker secret, so no extra credential has to be provisioned.
 *
 * Body: { "raceIds": [1, 2, 3] }
 */
export async function handleRerenderRaces(request: Request, env: Env): Promise<Response> {
  if (!isAuthorized(request, env)) {
    return errorResponse('Unauthorized', 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }

  const rawIds = (body as { raceIds?: unknown } | null)?.raceIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_RACES_PER_CALL) {
    return errorResponse('raceIds must be a non-empty array (max 50)', 400);
  }

  const raceIds = [...new Set(rawIds)];
  if (raceIds.some((id) => typeof id !== 'number' || !Number.isInteger(id) || id <= 0)) {
    return errorResponse('raceIds must be positive integers', 400);
  }

  for (const raceId of raceIds as number[]) {
    await refreshRacePosts(env, raceId);
  }

  return jsonResponse({ ok: true, refreshed: raceIds });
}

/**
 * POST /admin/plugin-release
 *
 * Announces the plugin release bundled with this Worker, once per version.
 * Called by `npm run deploy` after a successful Worker deploy. Also protected
 * by the Discord bot token so it cannot be triggered by a random caller.
 */
export async function handlePluginRelease(request: Request, env: Env): Promise<Response> {
  if (!isAuthorized(request, env)) {
    return errorResponse('Unauthorized', 401);
  }

  if (!isValidPluginRelease(PLUGIN_RELEASE)) {
    return errorResponse('Bundled plugin release notes are invalid', 500);
  }

  if (await hasAnnouncedPluginRelease(env.DB, PLUGIN_RELEASE.version)) {
    return jsonResponse({
      ok: true,
      version: PLUGIN_RELEASE.version,
      skipped: true,
      reason: 'already announced',
    });
  }

  const result = await announcePluginRelease(env, PLUGIN_RELEASE);
  if (result.posted > 0) {
    await markPluginReleaseAnnounced(env.DB, PLUGIN_RELEASE.version, new Date().toISOString());
  }

  return jsonResponse({
    ok: true,
    version: PLUGIN_RELEASE.version,
    posted: result.posted,
    skippedGuilds: result.skippedGuilds,
    skipped: result.posted === 0,
  });
}
