import { normalizeGuildSettings } from './announcements';
import type {
  AnnouncementPostData,
  GuildSettings,
  LapPayload,
  LinkedUser,
  TrackedAnnouncement,
} from './types';

export interface ExistingPb {
  best_lap_time_ms: number;
}

export interface PbRow {
  best_lap_time_ms: number;
  achieved_at: string;
  previous_best_ms: number | null;
  track_name: string | null;
  layout_name: string | null;
  car_name: string | null;
  car_class_name: string | null;
}

export interface LeaderboardRow {
  discord_user_id: string;
  display_name: string | null;
  best_lap_time_ms: number;
  car_name: string | null;
  car_class_name: string | null;
}

export interface RecentLapRow {
  id: number;
  lap_time_ms: number;
  recorded_at: string;
  track_name: string | null;
  layout_name: string | null;
  car_name: string | null;
  car_class_name: string | null;
  session_type: string | null;
  is_valid: number;
}

export interface TrackRow {
  track_id: number;
  layout_id: number;
  name: string;
  layout_name: string | null;
}

export interface CarRow {
  model_id: number;
  class_id: number;
  name: string;
  class_name: string | null;
}

export interface CarClassRow {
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
  await run(db.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').bind(guildId));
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
    'DELETE FROM pb_announcements WHERE guild_id = ? AND discord_user_id = ?',
    'DELETE FROM announcement_posts WHERE guild_id = ? AND discord_user_id = ?',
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
  await run(
    db
      .prepare('DELETE FROM pb_announcements WHERE guild_id = ? AND channel_id = ?')
      .bind(guildId, channelId),
  );
  await run(
    db
      .prepare('DELETE FROM announcement_posts WHERE guild_id = ? AND channel_id = ?')
      .bind(guildId, channelId),
  );
}

// ---------------------------------------------------------------------------
// Guild announcement settings
// ---------------------------------------------------------------------------

export async function getGuildSettings(db: D1Database, guildId: string): Promise<GuildSettings> {
  const row = await first<{ edit_enabled: unknown; edit_window: unknown }>(
    db.prepare('SELECT edit_enabled, edit_window FROM guild_settings WHERE guild_id = ? LIMIT 1').bind(guildId),
  );
  return normalizeGuildSettings(row);
}

export async function setEditEnabled(
  db: D1Database,
  guildId: string,
  enabled: boolean,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO guild_settings (guild_id, edit_enabled, edit_window)
         VALUES (?, ?, 3)
         ON CONFLICT(guild_id) DO UPDATE SET edit_enabled = excluded.edit_enabled`,
      )
      .bind(guildId, enabled ? 1 : 0),
  );
}

export async function setEditWindow(
  db: D1Database,
  guildId: string,
  window: number,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO guild_settings (guild_id, edit_enabled, edit_window)
         VALUES (?, 1, ?)
         ON CONFLICT(guild_id) DO UPDATE SET edit_window = excluded.edit_window`,
      )
      .bind(guildId, window),
  );
}

// ---------------------------------------------------------------------------
// Announcement tracking
// ---------------------------------------------------------------------------

export async function getLatestAnnouncementPostNumber(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<number> {
  const row = await first<{ post_number: number }>(
    db
      .prepare(
        `SELECT post_number FROM announcement_posts
         WHERE guild_id = ? AND channel_id = ?
         ORDER BY post_number DESC LIMIT 1`,
      )
      .bind(guildId, channelId),
  );
  return row && Number.isFinite(row.post_number) ? row.post_number : 0;
}

export async function insertAnnouncementPost(
  db: D1Database,
  data: AnnouncementPostData,
): Promise<number> {
  const postNumber = (await getLatestAnnouncementPostNumber(db, data.guildId, data.channelId)) + 1;
  await run(
    db
      .prepare(
        `INSERT INTO announcement_posts (
           guild_id, channel_id, post_number, message_id, discord_user_id, lap_id
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        data.guildId,
        data.channelId,
        postNumber,
        data.messageId,
        data.discordUserId,
        data.lapId,
      ),
  );
  return postNumber;
}

export async function getTrackedAnnouncement(
  db: D1Database,
  guildId: string,
  channelId: string,
  discordUserId: string,
  trackId: number,
  layoutId: number,
  carId: number,
): Promise<TrackedAnnouncement | null> {
  return first<TrackedAnnouncement>(
    db
      .prepare(
        `SELECT guild_id, channel_id, discord_user_id, track_id, layout_id, car_id,
                message_id, post_number, lap_id, updated_at
         FROM pb_announcements
         WHERE guild_id = ? AND channel_id = ? AND discord_user_id = ?
           AND track_id = ? AND layout_id = ? AND car_id = ?
         LIMIT 1`,
      )
      .bind(guildId, channelId, discordUserId, trackId, layoutId, carId),
  );
}

export async function upsertTrackedAnnouncement(
  db: D1Database,
  data: TrackedAnnouncement,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO pb_announcements (
           guild_id, channel_id, discord_user_id, track_id, layout_id, car_id,
           message_id, post_number, lap_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, channel_id, discord_user_id, track_id, layout_id, car_id) DO UPDATE SET
           message_id = excluded.message_id,
           post_number = excluded.post_number,
           lap_id = excluded.lap_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        data.guild_id,
        data.channel_id,
        data.discord_user_id,
        data.track_id,
        data.layout_id,
        data.car_id,
        data.message_id,
        data.post_number,
        data.lap_id,
        data.updated_at,
      ),
  );
}

export async function touchTrackedAnnouncement(
  db: D1Database,
  guildId: string,
  channelId: string,
  discordUserId: string,
  trackId: number,
  layoutId: number,
  carId: number,
  lapId: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `UPDATE pb_announcements
         SET lap_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE guild_id = ? AND channel_id = ? AND discord_user_id = ?
           AND track_id = ? AND layout_id = ? AND car_id = ?`,
      )
      .bind(lapId, guildId, channelId, discordUserId, trackId, layoutId, carId),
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
  layoutName?: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO tracks (track_id, layout_id, name, layout_name)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(track_id, layout_id) DO UPDATE SET
           name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE tracks.name END,
           layout_name = CASE
             WHEN excluded.layout_name IS NOT NULL AND excluded.layout_name NOT IN ('', 'Unknown layout')
             THEN excluded.layout_name ELSE tracks.layout_name END`,
      )
      .bind(trackId, layoutId, name, layoutName ?? null),
  );
}

export async function upsertCar(
  db: D1Database,
  modelId: number,
  classId: number,
  name: string,
  className?: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO cars (model_id, class_id, name, class_name)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(model_id, class_id) DO UPDATE SET
           name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE cars.name END,
           class_name = CASE
             WHEN excluded.class_name IS NOT NULL AND excluded.class_name NOT IN ('', 'Unknown class')
             THEN excluded.class_name ELSE cars.class_name END`,
      )
      .bind(modelId, classId, name, className ?? null),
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
           guild_id, discord_user_id, lap_id, track_id, layout_id, layout_name, car_id,
           car_class_id, car_class_name, lap_time_ms, is_valid, session_type,
           game_mode, player_name, race_room_user_id, recorded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        guildId,
        discordUserId,
        payload.lapId,
        payload.trackId,
        payload.layoutId,
        payload.layoutName ?? null,
        payload.carId,
        payload.carClassId,
        payload.carClassName ?? null,
        payload.lapTimeMs,
        1,
        payload.sessionType,
        payload.gameMode ?? null,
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

export interface ComboFilter {
  carId?: number;
  classId?: number;
}

function comboClauses(filter: ComboFilter): { sql: string; params: number[] } {
  if (filter.carId !== undefined) {
    return { sql: 'pb.car_id = ?', params: [filter.carId] };
  }
  if (filter.classId !== undefined) {
    return { sql: 'le.car_class_id = ?', params: [filter.classId] };
  }
  return { sql: '0', params: [] };
}

export async function getPbForUser(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  trackId: number,
  layoutId: number,
  filter: ComboFilter = {},
): Promise<PbRow | null> {
  const combo = comboClauses(filter);
  const params: Array<string | number> = [
    guildId,
    discordUserId,
    trackId,
    layoutId,
    ...combo.params,
  ];

  return first<PbRow>(
    db
      .prepare(
        `SELECT pb.best_lap_time_ms, pb.achieved_at, pb.previous_best_ms,
                t.name AS track_name, COALESCE(t.layout_name, le.layout_name) AS layout_name,
                c.name AS car_name, COALESCE(c.class_name, le.car_class_name) AS car_class_name
         FROM personal_bests pb
         LEFT JOIN lap_events le ON le.id = pb.lap_event_id
         LEFT JOIN tracks t ON t.track_id = pb.track_id AND t.layout_id = pb.layout_id
         LEFT JOIN cars c ON c.model_id = pb.car_id AND c.class_id = le.car_class_id
         WHERE pb.guild_id = ? AND pb.discord_user_id = ?
           AND pb.track_id = ? AND pb.layout_id = ? AND ${combo.sql}
         ORDER BY pb.best_lap_time_ms ASC
         LIMIT 1`,
      )
      .bind(...params),
  );
}

export async function getLeaderboard(
  db: D1Database,
  guildId: string,
  trackId: number,
  layoutId: number,
  filter: ComboFilter,
  limit: number,
): Promise<LeaderboardRow[]> {
  const combo = comboClauses(filter);
  const params: Array<string | number> = [guildId, trackId, layoutId, ...combo.params, limit];

  // Pick the car/class from the PB row that produced each driver's best time.
  // A class leaderboard spans multiple cars, so a plain GROUP BY would lose that detail.
  return all<LeaderboardRow>(
    db
      .prepare(
        `WITH ranked AS (
           SELECT pb.discord_user_id,
                  COALESCE(u.display_name, u.player_name, le.player_name) AS display_name,
                  pb.best_lap_time_ms,
                  COALESCE(c.name, 'Unknown car') AS car_name,
                  COALESCE(c.class_name, le.car_class_name, 'Unknown class') AS car_class_name,
                  ROW_NUMBER() OVER (
                    PARTITION BY pb.discord_user_id,
                                 COALESCE(u.display_name, u.player_name, le.player_name)
                    ORDER BY pb.best_lap_time_ms ASC, pb.lap_event_id ASC
                  ) AS rn
           FROM personal_bests pb
           LEFT JOIN lap_events le ON le.id = pb.lap_event_id
           LEFT JOIN users u ON u.guild_id = pb.guild_id AND u.discord_user_id = pb.discord_user_id
           LEFT JOIN cars c ON c.model_id = pb.car_id AND c.class_id = le.car_class_id
           WHERE pb.guild_id = ? AND pb.track_id = ? AND pb.layout_id = ? AND ${combo.sql}
         )
         SELECT discord_user_id, display_name, best_lap_time_ms, car_name, car_class_name
         FROM ranked
         WHERE rn = 1
         ORDER BY best_lap_time_ms ASC
         LIMIT ?`,
      )
      .bind(...params),
  );
}

export interface RecentLapFilters {
  trackId?: number;
  layoutId?: number;
  carId?: number;
  classId?: number;
}

export async function getRecentLaps(
  db: D1Database,
  guildId: string,
  discordUserId: string,
  filters: RecentLapFilters,
  limit: number,
): Promise<RecentLapRow[]> {
  const clauses = ['le.guild_id = ?', 'le.discord_user_id = ?'];
  const params: Array<string | number> = [guildId, discordUserId];

  if (filters.trackId !== undefined) {
    clauses.push('le.track_id = ?');
    params.push(filters.trackId);
  }
  if (filters.layoutId !== undefined) {
    clauses.push('le.layout_id = ?');
    params.push(filters.layoutId);
  }
  if (filters.carId !== undefined) {
    clauses.push('le.car_id = ?');
    params.push(filters.carId);
  }
  if (filters.classId !== undefined) {
    clauses.push('le.car_class_id = ?');
    params.push(filters.classId);
  }
  params.push(limit);

  return all<RecentLapRow>(
    db
      .prepare(
        `SELECT le.id, le.lap_time_ms, le.recorded_at, le.session_type, le.is_valid,
                COALESCE(t.name, 'Unknown track') AS track_name,
                COALESCE(t.layout_name, le.layout_name, 'Unknown layout') AS layout_name,
                COALESCE(c.name, 'Unknown car') AS car_name,
                COALESCE(c.class_name, le.car_class_name, 'Unknown class') AS car_class_name
         FROM lap_events le
         LEFT JOIN tracks t ON t.track_id = le.track_id AND t.layout_id = le.layout_id
         LEFT JOIN cars c ON c.model_id = le.car_id AND c.class_id = le.car_class_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY le.recorded_at DESC, le.id DESC
         LIMIT ?`,
      )
      .bind(...params),
  );
}

export async function listTracks(db: D1Database): Promise<TrackRow[]> {
  return all<TrackRow>(
    db
      .prepare(
        `SELECT DISTINCT track_id, layout_id, name, layout_name
         FROM tracks ORDER BY name, layout_name, track_id, layout_id`,
      ),
  );
}

export async function listCars(db: D1Database): Promise<CarRow[]> {
  return all<CarRow>(
    db
      .prepare(
        `SELECT DISTINCT model_id, class_id, name, class_name
         FROM cars ORDER BY name, class_name, model_id, class_id`,
      ),
  );
}

export async function listCarClasses(db: D1Database): Promise<CarClassRow[]> {
  return all<CarClassRow>(
    db
      .prepare(
        `SELECT class_id, name FROM (
           SELECT class_id, class_name AS name FROM cars
           WHERE class_name IS NOT NULL AND class_name <> '' AND class_name NOT LIKE 'Unknown%'
           UNION
           SELECT car_class_id AS class_id, car_class_name AS name FROM lap_events
           WHERE car_class_name IS NOT NULL AND car_class_name <> '' AND car_class_name NOT LIKE 'Unknown%'
         )
         ORDER BY name, class_id`,
      ),
  );
}
