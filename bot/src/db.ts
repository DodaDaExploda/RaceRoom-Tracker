import { normalizeGuildSettings } from './announcements';
import { classifyRaceFingerprintMatch } from './race-correlation';
import type {
  AnnouncementPostData,
  GuildSettings,
  LapPayload,
  LinkedUser,
  RacePayload,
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

export interface RaceRow {
  id: number;
  guild_id: string;
  game_mode: string;
  track_id: number;
  layout_id: number;
  track_name: string | null;
  layout_name: string | null;
  session_laps: number;
  started_at: string;
  finished_at: string | null;
  field_fingerprint: string | null;
  start_field_fingerprint: string | null;
  participant_count: number;
}

export interface RaceParticipantRow {
  id: number;
  race_id: number;
  guild_id: string;
  discord_user_id: string;
  race_room_user_id: number;
  player_name: string | null;
  display_name: string | null;
  car_number: number | null;
  car_id: number | null;
  car_class_id: number | null;
  car_name: string | null;
  car_class_name: string | null;
  start_position: number | null;
  finish_position: number | null;
  finish_status: string | null;
  completed_laps: number;
  best_lap_ms: number | null;
  total_time_ms: number | null;
  incident_points: number | null;
  max_incident_points: number | null;
  uploaded_at: string;
}

export interface RacePostRow {
  race_id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
  updated_at: string | null;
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
    'DELETE FROM race_participants WHERE guild_id = ? AND discord_user_id = ?',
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

export async function listRaceChannels(db: D1Database, guildId: string): Promise<string[]> {
  const rows = await all<{ channel_id: string }>(
    db.prepare('SELECT channel_id FROM race_channels WHERE guild_id = ?').bind(guildId),
  );
  return rows.map((row) => row.channel_id).filter((id): id is string => typeof id === 'string');
}

export async function addRaceChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('INSERT OR IGNORE INTO race_channels (guild_id, channel_id) VALUES (?, ?)')
      .bind(guildId, channelId),
  );
}

export async function removeRaceChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('DELETE FROM race_channels WHERE guild_id = ? AND channel_id = ?')
      .bind(guildId, channelId),
  );
  await run(
    db.prepare('DELETE FROM race_posts WHERE guild_id = ? AND channel_id = ?').bind(guildId, channelId),
  );
}

export async function listReleaseChannels(db: D1Database, guildId: string): Promise<string[]> {
  const rows = await all<{ channel_id: string }>(
    db.prepare('SELECT channel_id FROM release_channels WHERE guild_id = ?').bind(guildId),
  );
  return rows.map((row) => row.channel_id).filter((id): id is string => typeof id === 'string');
}

export async function addReleaseChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('INSERT OR IGNORE INTO release_channels (guild_id, channel_id) VALUES (?, ?)')
      .bind(guildId, channelId),
  );
}

export async function removeReleaseChannel(
  db: D1Database,
  guildId: string,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('DELETE FROM release_channels WHERE guild_id = ? AND channel_id = ?')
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
  payload: Pick<LapPayload, 'raceRoomUserId' | 'playerName'>,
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
// Race consolidation
// ---------------------------------------------------------------------------

const RACE_MATCH_WINDOW_MS = 10 * 60 * 1000;



/**
 * Find the race an upload belongs to. RaceRoom does not expose a shared race
 * identifier, so uploads are correlated by game mode, track/layout, lap count,
 * and a start time within ten minutes. Start/finish field fingerprints confirm
 * same-race or split when comparable; missing fingerprints fall back to the old
 * closest-start behavior.
 */
export async function findRaceForUpload(
  db: D1Database,
  guildId: string,
  payload: RacePayload,
): Promise<RaceRow | null> {
  const startedAt = Date.parse(payload.startedAt);
  const anchor = Number.isFinite(startedAt) ? startedAt : Date.now();
  const lower = new Date(anchor - RACE_MATCH_WINDOW_MS).toISOString();
  const upper = new Date(anchor + RACE_MATCH_WINDOW_MS).toISOString();

  const candidates = await all<RaceRow>(
    db
      .prepare(
        `SELECT * FROM races
         WHERE guild_id = ? AND game_mode = ? AND track_id = ? AND layout_id = ?
           AND session_laps = ? AND started_at >= ? AND started_at <= ?
         ORDER BY ABS(julianday(started_at) - julianday(?)) ASC, id ASC`,
      )
      .bind(
        guildId,
        payload.gameMode,
        payload.trackId,
        payload.layoutId,
        payload.sessionLaps,
        lower,
        upper,
        payload.startedAt,
      ),
  );

  if (candidates.length === 0) return null;

  let bestBoth: RaceRow | null = null;
  let bestOne: RaceRow | null = null;
  let bestInconclusive: RaceRow | null = null;

  for (const candidate of candidates) {
    const match = classifyRaceFingerprintMatch(
      payload.startFieldFingerprint,
      payload.fieldFingerprint,
      candidate.start_field_fingerprint,
      candidate.field_fingerprint,
    );

    if (match === 'both') {
      if (!bestBoth) bestBoth = candidate;
      continue;
    }
    if (match === 'one') {
      if (!bestOne) bestOne = candidate;
      continue;
    }
    if (match === 'inconclusive') {
      if (!bestInconclusive) bestInconclusive = candidate;
    }
    // 'split' candidates are never selected.
  }

  if (bestBoth) return bestBoth;
  if (bestOne) return bestOne;
  if (bestInconclusive) return bestInconclusive;

  // All candidates were confirmed splits.
  return null;
}

export async function insertRace(
  db: D1Database,
  guildId: string,
  payload: RacePayload,
  now: string,
): Promise<RaceRow> {
  const result = await run(
    db
      .prepare(
        `INSERT INTO races (
           guild_id, game_mode, track_id, layout_id, track_name, layout_name,
           session_laps, started_at, finished_at, field_fingerprint, start_field_fingerprint, participant_count,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        guildId,
        payload.gameMode,
        payload.trackId,
        payload.layoutId,
        payload.trackName,
        payload.layoutName,
        payload.sessionLaps,
        payload.startedAt,
        payload.finishedAt,
        payload.fieldFingerprint,
        payload.startFieldFingerprint ?? null,
        payload.participantCount,
        now,
        now,
      ),
  );

  const id = readLastRowId(result);
  if (!id) throw new Error('Inserted race has no id');
  const race = await getRace(db, id);
  if (!race) throw new Error(`Inserted race ${id} could not be read back`);
  return race;
}

export async function getRace(db: D1Database, raceId: number): Promise<RaceRow | null> {
  return first<RaceRow>(db.prepare('SELECT * FROM races WHERE id = ? LIMIT 1').bind(raceId));
}

/** Keep the widest observed field and the latest known finish time. */
export async function touchRace(
  db: D1Database,
  raceId: number,
  payload: RacePayload,
  now: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `UPDATE races
         SET finished_at = CASE
               WHEN finished_at IS NULL OR finished_at < ? THEN ? ELSE finished_at END,
             field_fingerprint = CASE
               WHEN field_fingerprint IS NULL OR field_fingerprint = '' THEN ? ELSE field_fingerprint END,
             start_field_fingerprint = CASE
               WHEN start_field_fingerprint IS NULL OR start_field_fingerprint = '' THEN ? ELSE start_field_fingerprint END,
             participant_count = MAX(participant_count, ?),
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        payload.finishedAt,
        payload.finishedAt,
        payload.fieldFingerprint,
        payload.startFieldFingerprint ?? null,
        payload.participantCount,
        now,
        raceId,
      ),
  );
}

export async function upsertRaceParticipant(
  db: D1Database,
  raceId: number,
  guildId: string,
  discordUserId: string,
  payload: RacePayload,
  now: string,
): Promise<boolean> {
  const driver = payload.driver;
  const result = await run(
    db
      .prepare(
        `INSERT INTO race_participants (
           race_id, guild_id, discord_user_id, race_room_user_id, player_name,
           car_number, car_id, car_class_id, start_position, finish_position,
           finish_status, completed_laps, best_lap_ms, total_time_ms,
           incident_points, max_incident_points, uploaded_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(race_id, discord_user_id) DO UPDATE SET
           race_room_user_id = excluded.race_room_user_id,
           player_name = excluded.player_name,
           car_number = excluded.car_number,
           car_id = excluded.car_id,
           car_class_id = excluded.car_class_id,
           start_position = COALESCE(excluded.start_position, race_participants.start_position),
           finish_position = COALESCE(excluded.finish_position, race_participants.finish_position),
           finish_status = excluded.finish_status,
           completed_laps = excluded.completed_laps,
           best_lap_ms = COALESCE(excluded.best_lap_ms, race_participants.best_lap_ms),
           total_time_ms = COALESCE(excluded.total_time_ms, race_participants.total_time_ms),
           incident_points = COALESCE(excluded.incident_points, race_participants.incident_points),
           max_incident_points = COALESCE(excluded.max_incident_points, race_participants.max_incident_points),
           uploaded_at = excluded.uploaded_at`,
      )
      .bind(
        raceId,
        guildId,
        discordUserId,
        driver.raceRoomUserId,
        driver.playerName,
        driver.carNumber,
        driver.carId,
        driver.carClassId,
        driver.startPosition,
        driver.finishPosition,
        driver.finishStatus,
        driver.completedLaps,
        driver.bestLapMs,
        driver.totalTimeMs,
        driver.incidentPoints ?? null,
        driver.maxIncidentPoints ?? null,
        now,
      ),
  );

  return readChanges(result) > 0;
}

export async function listRaceParticipants(
  db: D1Database,
  raceId: number,
): Promise<RaceParticipantRow[]> {
  return all<RaceParticipantRow>(
    db
      .prepare(
        `SELECT rp.*,
                COALESCE(u.display_name, u.player_name, rp.player_name) AS display_name,
                c.name AS car_name, c.class_name AS car_class_name
         FROM race_participants rp
         LEFT JOIN users u ON u.guild_id = rp.guild_id AND u.discord_user_id = rp.discord_user_id
         LEFT JOIN cars c ON c.model_id = rp.car_id AND c.class_id = rp.car_class_id
         WHERE rp.race_id = ?
         ORDER BY rp.id ASC`,
      )
      .bind(raceId),
  );
}

export async function listRaceIdsForUser(
  db: D1Database,
  guildId: string,
  discordUserId: string,
): Promise<number[]> {
  const rows = await all<{ race_id: number }>(
    db
      .prepare('SELECT DISTINCT race_id FROM race_participants WHERE guild_id = ? AND discord_user_id = ?')
      .bind(guildId, discordUserId),
  );
  return rows.map((row) => row.race_id).filter((id) => Number.isFinite(id));
}

export async function deleteEmptyRaces(db: D1Database, raceIds: number[]): Promise<void> {
  for (const raceId of raceIds) {
    const remaining = await first<{ count: number }>(
      db
        .prepare('SELECT COUNT(*) AS count FROM race_participants WHERE race_id = ?')
        .bind(raceId),
    );
    if (remaining && remaining.count > 0) continue;

    await run(db.prepare('DELETE FROM race_posts WHERE race_id = ?').bind(raceId));
    await run(db.prepare('DELETE FROM races WHERE id = ?').bind(raceId));
  }
}

export async function getRacePost(
  db: D1Database,
  raceId: number,
  channelId: string,
): Promise<RacePostRow | null> {
  return first<RacePostRow>(
    db
      .prepare('SELECT * FROM race_posts WHERE race_id = ? AND channel_id = ? LIMIT 1')
      .bind(raceId, channelId),
  );
}

export async function upsertRacePost(
  db: D1Database,
  data: RacePostRow,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO race_posts (race_id, guild_id, channel_id, message_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(race_id, channel_id) DO UPDATE SET
           message_id = excluded.message_id,
           updated_at = excluded.updated_at`,
      )
      .bind(data.race_id, data.guild_id, data.channel_id, data.message_id, data.updated_at),
  );
}

export async function listRacePosts(db: D1Database, raceId: number): Promise<RacePostRow[]> {
  return all<RacePostRow>(
    db.prepare('SELECT * FROM race_posts WHERE race_id = ?').bind(raceId),
  );
}

export async function deleteRacePost(
  db: D1Database,
  raceId: number,
  channelId: string,
): Promise<void> {
  await run(
    db
      .prepare('DELETE FROM race_posts WHERE race_id = ? AND channel_id = ?')
      .bind(raceId, channelId),
  );
}

function readLastRowId(result: D1Result): number | null {
  const metaLastRowId = (result.meta as { last_row_id?: number } | undefined)?.last_row_id;
  const directLastRowId = (result as unknown as { lastRowId?: number }).lastRowId;
  const id = metaLastRowId ?? directLastRowId;
  return typeof id === 'number' && Number.isFinite(id) && id > 0 ? id : null;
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

export async function listGuilds(db: D1Database): Promise<string[]> {
  const rows = await all<{ guild_id: string }>(
    db.prepare('SELECT guild_id FROM guilds ORDER BY created_at ASC'),
  );
  return rows.map((row) => row.guild_id);
}

export async function hasAnnouncedPluginRelease(
  db: D1Database,
  version: string,
): Promise<boolean> {
  const row = await first<{ version: string }>(
    db.prepare('SELECT version FROM plugin_releases WHERE version = ?').bind(version),
  );
  return row !== null;
}

export async function markPluginReleaseAnnounced(
  db: D1Database,
  version: string,
  announcedAt: string,
): Promise<void> {
  await run(
    db
      .prepare(
        `INSERT INTO plugin_releases (version, announced_at) VALUES (?, ?)
         ON CONFLICT(version) DO NOTHING`,
      )
      .bind(version, announcedAt),
  );
}
