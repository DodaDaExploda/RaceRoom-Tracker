import type { LapPayload, LinkedUser } from './types';

export interface ExistingPb {
  best_lap_time_ms: number;
}

export interface PbRow {
  best_lap_time_ms: number;
  achieved_at: string;
  previous_best_ms: number | null;
  track_name: string | null;
  car_name: string | null;
}

export interface LeaderboardRow {
  discord_user_id: string;
  display_name: string | null;
  best_lap_time_ms: number;
}

export interface RecentLapRow {
  id: number;
  lap_time_ms: number;
  recorded_at: string;
  track_id: number;
  layout_id: number;
  car_id: number;
  session_type: string | null;
  is_valid: number;
}

export interface TrackRow {
  track_id: number;
  layout_id: number;
  name: string;
}

export interface CarRow {
  model_id: number;
  class_id: number;
  name: string;
}

export interface LapInsertData {
  guildId: string;
  discordUserId: string;
  payload: LapPayload;
}

async function all<T>(statement: D1PreparedStatement): Promise<T[]> {
  const result = await statement.all<T>();
  const success = (result as unknown as { success?: boolean } | null)?.success;
  if (!result || success === false) throw new Error('D1 read failed');
  return Array.isArray(result.results) ? (result.results as T[]) : [];
}

async function first<T>(statement: D1PreparedStatement): Promise<T | null> {
  return (await statement.first<T>()) ?? null;
}

async function run(statement: D1PreparedStatement): Promise<D1Result> {
  const result = await statement.run();
  const success = (result as unknown as { success?: boolean } | null)?.success;
  if (!result || success === false) throw new Error('D1 write failed');
  return result;
}

function readChanges(result: D1Result): number {
  const metaChanges = (result.meta as { changes?: number } | undefined)?.changes;
  const directChanges = (result as unknown as { changes?: number }).changes;
  const changes = metaChanges ?? directChanges ?? 0;
  return Number.isFinite(changes) ? changes : 0;
}

// ---------------------------------------------------------------------------
// Guilds, consent, and users
// ---------------------------------------------------------------------------

export async function upsertGuild(db: D1Database, guildId: string): Promise<void> {
  await run(db.prepare('INSERT OR IGNORE INTO guilds (guild_id) VALUES (?)').bind(guildId));
}

export async function findUserByToken(db: D1Database, tokenHash: string): Promise<LinkedUser | null> {
  return first<LinkedUser>(
    db
      .prepare('SELECT * FROM users WHERE link_token_hash = ? AND revoked_at IS NULL LIMIT 1')
      .bind(tokenHash),
  );
}

export async function findUserByDiscord(
  db: D1Database,
  guildId: string,
  discordUserId: string,
): Promise<LinkedUser | null> {
  return first<LinkedUser>(
    db
      .prepare('SELECT * FROM users WHERE guild_id = ? AND discord_user_id = ? LIMIT 1')
      .bind(guildId, discordUserId),
  );
}

export async function upsertConnectedUser(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  displayName: string,
  tokenHash: string,
  now: string,
): Promise<void> {
  const consentVersion = 'v1';
  await run(
    db
      .prepare(
        `INSERT INTO users (
           guild_id, discord_user_id, display_name, link_token_hash, linked_at,
           consent_version, consent_accepted_at, revoked_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(guild_id, discord_user_id) DO UPDATE SET
           display_name = excluded.display_name,
           link_token_hash = excluded.link_token_hash,
           linked_at = excluded.linked_at,
           consent_version = excluded.consent_version,
           consent_accepted_at = excluded.consent_accepted_at,
           revoked_at = NULL`,
      )
      .bind(guildId, discordUserId, displayName, tokenHash, now, consentVersion, now),
  );
}

export async function revokeUser(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  now: string,
): Promise<boolean> {
  const result = await run(
    db
      .prepare(
        `UPDATE users SET revoked_at = ?
         WHERE guild_id = ? AND discord_user_id = ? AND revoked_at IS NULL`,
      )
      .bind(now, guildId, discordUserId),
  );
  return readChanges(result) > 0;
}

export async function deleteUserData(
  db: D1Database,
  guildId: string,
  discordUserId: string,
): Promise<void> {
  const statements = [
    'DELETE FROM personal_bests WHERE guild_id = ? AND discord_user_id = ?',
    'DELETE FROM lap_events WHERE guild_id = ? AND discord_user_id = ?',
    'DELETE FROM consent_events WHERE guild_id = ? AND discord_user_id = ?',
    'DELETE FROM users WHERE guild_id = ? AND discord_user_id = ?',
  ];
  for (const sql of statements) {
    await run(db.prepare(sql).bind(guildId, discordUserId));
  }
}

export async function insertConsentEvent(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  action: 'connect' | 'disconnect' | 'forgetme',
  consentVersion: string,
  now: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO consent_events (guild_id, discord_user_id, action, consent_version, occurred_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(guildId, discordUserId, action, consentVersion, now),
  );
}

// ---------------------------------------------------------------------------
// Announcement channels
// ---------------------------------------------------------------------------

export async function listAnnouncementChannels(db: D1Database, guildId: string): Promise<string[]> {
  const rows = await all<{ channel_id: string }>(
    db.prepare('SELECT channel_id FROM announcement_channels WHERE guild_id = ?').bind(guildId),
  );
  return rows.map((row) => row.channel_id).filter((id): id is string => typeof id === 'string');
}

export async function addAnnouncementChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('INSERT OR IGNORE INTO announcement_channels (guild_id, channel_id) VALUES (?, ?)')
      .bind(guildId, channelId),
  );
}

export async function removeAnnouncementChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('DELETE FROM announcement_channels WHERE guild_id = ? AND channel_id = ?')
      .bind(guildId, channelId),
  );
}

// ---------------------------------------------------------------------------
// Lap ingestion / personal bests
// ---------------------------------------------------------------------------

export async function upsertTrack(
  db: D1Database,
  trackId: number,
  layoutId: number,
  name: string,
): Promise<void> {
  await run(
    db
      .prepare('INSERT OR IGNORE INTO tracks (track_id, layout_id, name) VALUES (?, ?, ?)')
      .bind(trackId, layoutId, name),
  );
}

export async function upsertCar(
  db: D1Database,
  modelId: number,
  classId: number,
  name: string,
): Promise<void> {
  await run(
    db
      .prepare('INSERT OR IGNORE INTO cars (model_id, class_id, name) VALUES (?, ?, ?)')
      .bind(modelId, classId, name),
  );
}

export async function getLapEventId(db: D1Database, lapId: string): Promise<number | null> {
  const row = await first<{ id: number }>(
    db.prepare('SELECT id FROM lap_events WHERE lap_id = ? LIMIT 1').bind(lapId),
  );
  return row && Number.isFinite(row.id) ? row.id : null;
}

export async function insertLapEvent(
  db: D1Database,
  data: LapInsertData,
): Promise<{ inserted: boolean; lapEventId: number | null }> {
  const { guildId, discordUserId, payload } = data;
  const result = await run(
    db
      .prepare(
        `INSERT OR IGNORE INTO lap_events (
           guild_id, discord_user_id, lap_id, track_id, layout_id, car_id,
           car_class_id, lap_time_ms, is_valid, session_type, player_name,
           race_room_user_id, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        guildId,
        discordUserId,
        payload.lapId,
        payload.trackId,
        payload.layoutId,
        payload.carId,
        payload.carClassId,
        payload.lapTimeMs,
        1,
        payload.sessionType,
        payload.playerName,
        payload.raceRoomUserId,
        payload.recordedAt,
      ),
  );

  const inserted = readChanges(result) > 0;
  return { inserted, lapEventId: inserted ? await getLapEventId(db, payload.lapId) : null };
}

export async function getPersonalBest(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  trackId: number,
  layoutId: number,
  carId: number,
): Promise<ExistingPb | null> {
  const row = await first<ExistingPb>(
    db
      .prepare(
        `SELECT best_lap_time_ms FROM personal_bests
         WHERE guild_id = ? AND discord_user_id = ? AND track_id = ? AND layout_id = ? AND car_id = ?
         LIMIT 1`,
      )
      .bind(guildId, discordUserId, trackId, layoutId, carId),
  );
  return row && Number.isFinite(row.best_lap_time_ms) ? row : null;
}

export interface UpsertPersonalBestData {
  guildId: string;
  discordUserId: string;
  trackId: number;
  layoutId: number;
  carId: number;
  bestLapTimeMs: number;
  lapEventId: number;
  previousBestMs: number | null;
  achievedAt: string;
}

export async function upsertPersonalBest(db: D1Database, data: UpsertPersonalBestData): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO personal_bests (
           guild_id, discord_user_id, track_id, layout_id, car_id,
           best_lap_time_ms, lap_event_id, previous_best_ms, achieved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, discord_user_id, track_id, layout_id, car_id) DO UPDATE SET
           best_lap_time_ms = excluded.best_lap_time_ms,
           lap_event_id = excluded.lap_event_id,
           previous_best_ms = excluded.previous_best_ms,
           achieved_at = excluded.achieved_at`,
      )
      .bind(
        data.guildId,
        data.discordUserId,
        data.trackId,
        data.layoutId,
        data.carId,
        data.bestLapTimeMs,
        data.lapEventId,
        data.previousBestMs,
        data.achievedAt,
      ),
  );
}

export async function updateUserAfterUpload(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  payload: LapPayload,
  now: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `UPDATE users
         SET last_upload_at = ?,
             race_room_user_id = ?,
             player_name = ?
         WHERE guild_id = ? AND discord_user_id = ? AND revoked_at IS NULL`,
      )
      .bind(now, payload.raceRoomUserId, payload.playerName, guildId, discordUserId),
  );
}

// ---------------------------------------------------------------------------
// Slash command reads
// ---------------------------------------------------------------------------

export async function getPbForUser(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  trackId: number,
  layoutId: number,
  carId: number,
): Promise<PbRow | null> {
  return first<PbRow>(
    db
      .prepare(
        `SELECT pb.best_lap_time_ms, pb.achieved_at, pb.previous_best_ms,
                t.name AS track_name, c.name AS car_name
         FROM personal_bests pb
         LEFT JOIN tracks t ON t.track_id = pb.track_id AND t.layout_id = pb.layout_id
         LEFT JOIN cars c ON c.model_id = pb.car_id
         WHERE pb.guild_id = ? AND pb.discord_user_id = ?
           AND pb.track_id = ? AND pb.layout_id = ? AND pb.car_id = ?
         LIMIT 1`,
      )
      .bind(guildId, discordUserId, trackId, layoutId, carId),
  );
}

export async function getLeaderboard(
  db: D1Database,
  guildId: string,
  trackId: number,
  layoutId: number,
  carId: number,
  limit: number,
): Promise<LeaderboardRow[]> {
  return all<LeaderboardRow>(
    db
      .prepare(
        `SELECT pb.discord_user_id, u.display_name, pb.best_lap_time_ms
         FROM personal_bests pb
         LEFT JOIN users u ON u.guild_id = pb.guild_id AND u.discord_user_id = pb.discord_user_id
         WHERE pb.guild_id = ? AND pb.track_id = ? AND pb.layout_id = ? AND pb.car_id = ?
         ORDER BY pb.best_lap_time_ms ASC
         LIMIT ?`,
      )
      .bind(guildId, trackId, layoutId, carId, limit),
  );
}

export interface RecentLapFilters {
  trackId?: number;
  layoutId?: number;
  carId?: number;
}

export async function getRecentLaps(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  filters: RecentLapFilters,
  limit: number,
): Promise<RecentLapRow[]> {
  const clauses = ['guild_id = ?', 'discord_user_id = ?'];
  const params: Array<string | number> = [guildId, discordUserId];

  if (filters.trackId !== undefined) {
    clauses.push('track_id = ?');
    params.push(filters.trackId);
  }
  if (filters.layoutId !== undefined) {
    clauses.push('layout_id = ?');
    params.push(filters.layoutId);
  }
  if (filters.carId !== undefined) {
    clauses.push('car_id = ?');
    params.push(filters.carId);
  }
  params.push(limit);

  return all<RecentLapRow>(
    db
      .prepare(
        `SELECT id, lap_time_ms, recorded_at, track_id, layout_id, car_id, session_type, is_valid
         FROM lap_events
         WHERE ${clauses.join(' AND ')}
         ORDER BY recorded_at DESC, id DESC
         LIMIT ?`,
      )
      .bind(...params),
  );
}

export async function listTracks(db: D1Database): Promise<TrackRow[]> {
  return all<TrackRow>(
    db.prepare('SELECT DISTINCT track_id, layout_id, name FROM tracks ORDER BY name, track_id, layout_id'),
  );
}

export async function listCars(db: D1Database): Promise<CarRow[]> {
  return all<CarRow>(
    db.prepare('SELECT DISTINCT model_id, class_id, name FROM cars ORDER BY name, model_id, class_id'),
  );
}
