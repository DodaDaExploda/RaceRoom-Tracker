import { sha256Hex } from './auth';
import {
  findUserByToken,
  getPersonalBest,
  insertLapEvent,
  updateUserAfterUpload,
  upsertCar,
  upsertPersonalBest,
  upsertTrack,
} from './db';
import { postPbEmbed } from './discord';
import { errorResponse, jsonResponse } from './http';
import { computePbOutcome } from './pb';
import type { Env, LapPayload, LinkedUser } from './types';

const MIN_LAP_TIME_MS = 1_000;
const MAX_LAP_TIME_MS = 3_600_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
}

export function isValidLapPayload(value: unknown): value is LapPayload {
  if (!isRecord(value)) return false;

  if (typeof value.lapId !== 'string' || value.lapId.trim().length === 0) return false;

  if (
    !isNonNegativeInteger(value.trackId) ||
    !isNonNegativeInteger(value.layoutId) ||
    !isNonNegativeInteger(value.carId) ||
    !isNonNegativeInteger(value.carClassId) ||
    !isInteger(value.raceRoomUserId)
  ) {
    return false;
  }

  if (
    typeof value.trackName !== 'string' ||
    typeof value.carName !== 'string' ||
    typeof value.playerName !== 'string' ||
    typeof value.sessionType !== 'string'
  ) {
    return false;
  }

  if (
    (value.layoutName !== undefined && typeof value.layoutName !== 'string') ||
    (value.carClassName !== undefined && typeof value.carClassName !== 'string')
  ) {
    return false;
  }

  if (
    typeof value.lapTimeMs !== 'number' ||
    !Number.isFinite(value.lapTimeMs) ||
    value.lapTimeMs < MIN_LAP_TIME_MS ||
    value.lapTimeMs > MAX_LAP_TIME_MS
  ) {
    return false;
  }

  if (value.isValid !== true) return false;
  if (value.gameMode !== undefined && typeof value.gameMode !== 'string') return false;
  if (typeof value.recordedAt !== 'string' || !Number.isFinite(Date.parse(value.recordedAt))) {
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

/** POST /api/laps: authenticate, dedupe, compute/update PB, schedule the embed. */
export async function handleLapIngestion(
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
  if (!isValidLapPayload(json)) return errorResponse('Invalid lap payload', 400);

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
    await upsertCar(
      env.DB,
      payload.carId,
      payload.carClassId,
      payload.carName,
      payload.carClassName,
    );

    const insert = await insertLapEvent(env.DB, {
      guildId: user.guild_id,
      discordUserId: user.discord_user_id,
      payload,
    });

    if (!insert.inserted) {
      return jsonResponse({ ok: true, duplicate: true, isPb: false });
    }

    const existing = await getPersonalBest(
      env.DB,
      user.guild_id,
      user.discord_user_id,
      payload.trackId,
      payload.layoutId,
      payload.carId,
    );
    const outcome = computePbOutcome(existing?.best_lap_time_ms ?? null, payload.lapTimeMs);

    if (outcome.isPb) {
      if (insert.lapEventId === null) {
        throw new Error(`Inserted lap event has no id: ${payload.lapId}`);
      }
      await upsertPersonalBest(env.DB, {
        guildId: user.guild_id,
        discordUserId: user.discord_user_id,
        trackId: payload.trackId,
        layoutId: payload.layoutId,
        carId: payload.carId,
        bestLapTimeMs: payload.lapTimeMs,
        lapEventId: insert.lapEventId,
        previousBestMs: outcome.previousBestMs,
        achievedAt: payload.recordedAt,
      });
    }

    await updateUserAfterUpload(
      env.DB,
      user.guild_id,
      user.discord_user_id,
      payload,
      now,
    );

    if (outcome.isPb) {
      ctx.waitUntil(
        postPbEmbed(env, {
          guildId: user.guild_id,
          discordUserId: user.discord_user_id,
          lapId: payload.lapId,
          trackId: payload.trackId,
          layoutId: payload.layoutId,
          trackName: payload.trackName,
          layoutName: payload.layoutName ?? 'Unknown layout',
          carId: payload.carId,
          carClassId: payload.carClassId,
          carName: payload.carName,
          carClassName: payload.carClassName ?? 'Unknown class',
          lapTimeMs: payload.lapTimeMs,
          previousBestMs: outcome.previousBestMs,
          deltaMs: outcome.deltaMs,
          sessionType: payload.sessionType,
          gameMode: payload.gameMode,
          playerName: payload.playerName,
          raceRoomUserId: payload.raceRoomUserId,
          recordedAt: payload.recordedAt,
        }),
      );
    }

    return jsonResponse(
      {
        ok: true,
        isPb: outcome.isPb,
        duplicate: false,
        lapTimeMs: payload.lapTimeMs,
        previousBestMs: outcome.previousBestMs,
        deltaMs: outcome.deltaMs,
      },
      202,
    );
  } catch (error) {
    console.error('Lap ingestion failed', error);
    return errorResponse('Unable to store lap', 500);
  }
}
