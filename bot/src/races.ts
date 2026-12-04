import { sha256Hex } from './auth';
import {
  findRaceForUpload,
  findUserByToken,
  insertRace,
  touchRace,
  updateUserAfterUpload,
  upsertCar,
  upsertRaceParticipant,
  upsertTrack,
} from './db';
import { refreshRacePosts } from './discord';
import { errorResponse, jsonResponse } from './http';
import type { Env, LinkedUser, RacePayload } from './types';

const MIN_LAP_TIME_MS = 1_000;
const MAX_LAP_TIME_MS = 3_600_000;
const MAX_RACE_TIME_MS = 24 * 60 * 60 * 1_000;
const MAX_PARTICIPANTS = 200;

const RACE_GAME_MODES = new Set(['Multiplayer', 'MultiplayerRanked']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

function isValidPosition(value: unknown): value is number | null | undefined {
  return value === null || value === undefined || isNonNegativeInteger(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isLapTime(value: unknown): value is number | null | undefined {
  return (
    value === null ||
    value === undefined ||
    (isInteger(value) && value >= MIN_LAP_TIME_MS && value <= MAX_LAP_TIME_MS)
  );
}

function isRaceTime(value: unknown): value is number | null | undefined {
  return (
    value === null ||
    value === undefined ||
    (isInteger(value) && value >= MIN_LAP_TIME_MS && value <= MAX_RACE_TIME_MS)
  );
}

function isIncidentCount(value: unknown): value is number | null | undefined {
  return (
    value === null ||
    value === undefined ||
    (isInteger(value) && value >= 0 && value <= 1_000)
  );
}

/**
 * Validate one plugin race-result upload. Only RaceRoom community and ranked
 * multiplayer races are accepted; leaderboard and offline modes are rejected.
 */
export function isValidRacePayload(value: unknown): value is RacePayload {
  if (!isRecord(value)) return false;

  if (typeof value.gameMode !== 'string' || !RACE_GAME_MODES.has(value.gameMode)) return false;

  if (
    !isNonNegativeInteger(value.trackId) ||
    !isNonNegativeInteger(value.layoutId) ||
    !isNonNegativeInteger(value.sessionLaps) ||
    value.sessionLaps > 1_000
  ) {
    return false;
  }

  if (
    typeof value.trackName !== 'string' ||
    typeof value.layoutName !== 'string' ||
    typeof value.fieldFingerprint !== 'string' ||
    value.fieldFingerprint.length === 0 ||
    value.fieldFingerprint.length > 128
  ) {
    return false;
  }

  const startFieldFingerprint = value.startFieldFingerprint;
  if (
    startFieldFingerprint !== undefined &&
    startFieldFingerprint !== null &&
    (typeof startFieldFingerprint !== 'string' ||
      startFieldFingerprint.length === 0 ||
      startFieldFingerprint.length > 128)
  ) {
    return false;
  }

  if (!isTimestamp(value.startedAt) || !isTimestamp(value.finishedAt)) return false;

  if (
    !isNonNegativeInteger(value.participantCount) ||
    value.participantCount > MAX_PARTICIPANTS
  ) {
    return false;
  }

  if (!isRecord(value.driver)) return false;
  const driver = value.driver;

  if (
    !isNonNegativeInteger(driver.raceRoomUserId) ||
    typeof driver.playerName !== 'string' ||
    !isNonNegativeInteger(driver.carNumber) ||
    !isNonNegativeInteger(driver.carId) ||
    !isNonNegativeInteger(driver.carClassId) ||
    (driver.carName !== undefined && typeof driver.carName !== 'string') ||
    (driver.carClassName !== undefined && typeof driver.carClassName !== 'string') ||
    !isValidPosition(driver.startPosition) ||
    !isValidPosition(driver.finishPosition) ||
    typeof driver.finishStatus !== 'string' ||
    !isNonNegativeInteger(driver.completedLaps) ||
    !isLapTime(driver.bestLapMs) ||
    !isRaceTime(driver.totalTimeMs) ||
    !isIncidentCount(driver.incidentPoints) ||
    !isIncidentCount(driver.maxIncidentPoints)
  ) {
    return false;
  }

  return true;
}

function readBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * POST /api/races: authenticate, correlate the upload with an existing race or
 * create one, store the caller's own result, and refresh the race embed.
 */
export async function handleRaceIngestion(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const token = readBearerToken(request);
  if (!token) return errorResponse('Missing or invalid Authorization header', 401);

  let tokenHash: string;
  try {
    tokenHash = await sha256Hex(token);
  } catch (error) {
    console.error('Token hashing failed', error);
    return errorResponse('Unable to authenticate', 500);
  }

  let user: LinkedUser | null;
  try {
    user = await findUserByToken(env.DB, tokenHash);
  } catch (error) {
    console.error('Token lookup failed', error);
    return errorResponse('Unable to authenticate', 500);
  }
  if (!user) return errorResponse('Unknown or revoked upload token', 401);

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse('Invalid JSON body', 400);
  }
  if (!isValidRacePayload(json)) return errorResponse('Invalid race payload', 400);

  const payload = json;
  const now = new Date().toISOString();

  try {
    await upsertTrack(
      env.DB,
      payload.trackId,
      payload.layoutId,
      payload.trackName,
      payload.layoutName,
    );
    if (typeof payload.driver.carName === 'string' && payload.driver.carName.trim()) {
      await upsertCar(
        env.DB,
        payload.driver.carId,
        payload.driver.carClassId,
        payload.driver.carName,
        payload.driver.carClassName,
      );
    }
    const existing = await findRaceForUpload(env.DB, user.guild_id, payload);
    const race = existing ?? (await insertRace(env.DB, user.guild_id, payload, now));

    if (existing) await touchRace(env.DB, existing.id, payload, now);

    await upsertRaceParticipant(
      env.DB,
      race.id,
      user.guild_id,
      user.discord_user_id,
      payload,
      now,
    );

    await updateUserAfterUpload(
      env.DB,
      user.guild_id,
      user.discord_user_id,
      {
        // Keep the last known identity when a race frame did not expose it.
        raceRoomUserId: payload.driver.raceRoomUserId || user.race_room_user_id || 0,
        playerName: payload.driver.playerName || user.player_name || '',
      },
      now,
    );

    ctx.waitUntil(refreshRacePosts(env, race.id));

    return jsonResponse(
      {
        ok: true,
        raceId: race.id,
        created: existing === null,
      },
      202,
    );
  } catch (error) {
    console.error('Race ingestion failed', error);
    return errorResponse('Unable to store race result', 500);
  }
}
