import { buildPbEmbed, buildRaceEmbed } from '../src/embed';
import type { PbEmbedData, RaceEmbedData } from '../src/types';

// Runs under Node during a one-time operational migration, not in the Worker.
// Keep Node-only declarations local so Worker source stays free of them.
declare const process: {
  argv: string[];
  cwd(): string;
  env: Record<string, string | undefined>;
  exit(code?: number): never;
};

declare const __dirname: string;
declare const Buffer: { byteLength(value: string): number };

interface SpawnSyncResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

interface ChildProcessModuleLike {
  spawnSync(
    command: string,
    args: string[],
    options: { cwd: string; encoding: 'utf8'; maxBuffer?: number },
  ): SpawnSyncResult;
}

interface FsModuleLike {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}

interface PathModuleLike {
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
}

interface HttpsRequestLike {
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'timeout', listener: () => void): void;
  destroy(error?: Error): void;
  write(body: string): void;
  end(): void;
}

interface HttpsResponseLike {
  statusCode?: number;
  headers: Record<string, string | string[] | undefined>;
  setEncoding(encoding: string): void;
  on(event: 'data', listener: (chunk: string) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
}

interface HttpsModuleLike {
  request(
    url: string,
    options: { method: string; headers: Record<string, string>; timeout?: number },
    callback: (response: HttpsResponseLike) => void,
  ): HttpsRequestLike;
}

declare function require(id: 'node:child_process'): ChildProcessModuleLike;
declare function require(id: 'node:fs'): FsModuleLike;
declare function require(id: 'node:path'): PathModuleLike;
declare function require(id: 'node:https'): HttpsModuleLike;
declare function require(id: 'child_process'): ChildProcessModuleLike;
declare function require(id: 'fs'): FsModuleLike;
declare function require(id: 'path'): PathModuleLike;
declare function require(id: 'https'): HttpsModuleLike;

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const httpsMod = require('node:https');


const DISCORD_API_BASE = 'https://discord.com/api/v10';
const MAX_RETRY_DELAY_MS = 5_000;
const DELAY_BETWEEN_EDITS_MS = 150;

interface PbAnnouncementRow {
  guild_id: string;
  channel_id: string;
  discord_user_id: string;
  track_id: number;
  layout_id: number;
  car_id: number;
  message_id: string;
  lap_id: string;
  lap_time_ms: number | null;
  session_type: string | null;
  game_mode: string | null;
  player_name: string | null;
  race_room_user_id: number | null;
  recorded_at: string | null;
  le_layout_name: string | null;
  car_class_id: number | null;
  car_class_name: string | null;
  le_id: number | null;
  track_name: string | null;
  track_layout_name: string | null;
  car_name: string | null;
  car_class_name_table: string | null;
  previous_best_ms: number | null;
  best_lap_time_ms: number | null;
  pb_lap_event_id: number | null;
}

interface RacePostDbRow {
  race_id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
}

interface RaceDbRow {
  id: number;
  guild_id: string;
  game_mode: string;
  track_id: number;
  layout_id: number;
  track_name: string | null;
  layout_name: string | null;
  session_laps: number;
  started_at: string;
  participant_count: number;
}

interface RaceParticipantDbRow {
  race_id: number;
  display_name: string | null;
  player_name: string | null;
  car_name: string | null;
  car_class_name: string | null;
  start_position: number | null;
  finish_position: number | null;
  finish_status: string | null;
  best_lap_ms: number | null;
  total_time_ms: number | null;
  incident_points: number | null;
  max_incident_points: number | null;
}

interface DiscordPatchResult {
  ok: boolean;
  status: number;
  body: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readDevVarsToken(botDir: string): string | null {
  const file = path.join(botDir, '.dev.vars');
  if (!fs.existsSync(file)) return null;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*DISCORD_BOT_TOKEN\s*=\s*(.*)$/.exec(line);
    if (match) return match[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

function parseArgs(argv: string[]): { dryRun: boolean } {
  return { dryRun: argv.includes('--dry-run') };
}

function runWranglerJson(botDir: string, sql: string): unknown[] {
  const wranglerBin = path.join(botDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  if (!fs.existsSync(wranglerBin)) {
    throw new Error('wrangler is not installed in bot/. Run npm install in bot/.');
  }

  const localConfig = path.join(botDir, 'wrangler.local.toml');
  if (!fs.existsSync(localConfig)) {
    throw new Error('bot/wrangler.local.toml is missing.');
  }

  const result = spawnSync(
    process.env.npm_node_execpath || 'node',
    [
      wranglerBin,
      'd1',
      'execute',
      'simhub-laptimer-bot-db',
      '--config',
      'wrangler.local.toml',
      '--remote',
      '--json',
      '--command',
      sql,
    ],
    { cwd: botDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
  );

  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.status !== 0) {
    throw new Error(`wrangler d1 execute failed (${result.status}):\n${stderr || stdout}`);
  }

  const text = stdout.trim();
  if (!text) return [];
  try {
    return JSON.parse(text) as unknown[];
  } catch (error) {
    throw new Error(`Failed to parse wrangler JSON output: ${String(error)}\n${text.slice(0, 500)}`);
  }
}

function extractRows<T>(payload: unknown[]): T[] {
  // wrangler v3 --json typically returns [{results:[...], success:true, ...}]
  if (!Array.isArray(payload)) return [];
  const first = payload[0] as { results?: unknown; success?: boolean } | undefined;
  if (first && Array.isArray(first.results)) return first.results as T[];
  // Defensive: sometimes results are directly an array
  if (payload.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
    const maybeRows = payload as T[];
    // Heuristic: if it looks like result metadata, don't treat as rows
    if ('results' in (maybeRows[0] as object)) return [];
    return maybeRows;
  }
  return [];
}

async function discordPatch(
  token: string,
  channelId: string,
  messageId: string,
  body: string,
): Promise<DiscordPatchResult> {
  const url = `${DISCORD_API_BASE}/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`;
  return requestDiscord(token, 'PATCH', url, body);
}

async function requestDiscord(
  token: string,
  method: string,
  url: string,
  body: string,
): Promise<DiscordPatchResult> {
  const maxAttempts = 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const result = await rawRequest(token, method, url, body);
    if (result.status === 429 && attempt < maxAttempts - 1) {
      const retryAfterMs = readRetryAfterMs(result.body, result.headers);
      const code = readDiscordErrorCode(result.body);
      // Code 30046 = old-message edit cap per channel (5 per 5 min). retry_after can be tiny;
      // wait long enough for the window to move.
      const waitMs =
        code === 30046
          ? Math.max(retryAfterMs ?? 0, 20_000)
          : retryAfterMs;
      if (waitMs !== null && waitMs > 0) {
        console.warn(`Rate limited${code ? ` (code ${code})` : ''}, waiting ${waitMs}ms...`);
        await sleep(waitMs);
        continue;
      }
    }
    return { ok: result.status >= 200 && result.status < 300, status: result.status, body: result.body };
  }
  return { ok: false, status: 429, body: 'rate limited' };
}

function readDiscordErrorCode(body: string): number | null {
  try {
    const payload = JSON.parse(body) as { code?: number | string };
    const value = Number(payload.code);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

interface RawResult {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

function rawRequest(token: string, method: string, url: string, body: string): Promise<RawResult> {
  return new Promise((resolve, reject) => {
    const req = httpsMod.request(
      url,
      {
        method,
        headers: {
          Authorization: `Bot ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': new TextEncoder().encode(body).length.toString(),
        },
        timeout: 15_000,
      },
      (res) => {
        res.setEncoding('utf8');
        let text = '';
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('error', reject);
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function readRetryAfterMs(
  body: string,
  headers: Record<string, string | string[] | undefined>,
): number | null {
  let seconds: number | undefined;
  try {
    const payload = JSON.parse(body) as { retry_after?: number | string };
    seconds = Number(payload.retry_after);
  } catch {
    const header = headers['retry-after'];
    const value = Array.isArray(header) ? header[0] : header;
    seconds = value === undefined ? Number.NaN : Number(value);
  }
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(Math.ceil(seconds * 1_000), MAX_RETRY_DELAY_MS);
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : value == null ? null : String(value);
}

function normalizePbRow(raw: Record<string, unknown>): PbAnnouncementRow {
  return {
    guild_id: asString(raw.guild_id) ?? '',
    channel_id: asString(raw.channel_id) ?? '',
    discord_user_id: asString(raw.discord_user_id) ?? '',
    track_id: asNumber(raw.track_id) ?? 0,
    layout_id: asNumber(raw.layout_id) ?? 0,
    car_id: asNumber(raw.car_id) ?? 0,
    message_id: asString(raw.message_id) ?? '',
    lap_id: asString(raw.lap_id) ?? '',
    lap_time_ms: asNumber(raw.lap_time_ms),
    session_type: asString(raw.session_type),
    game_mode: asString(raw.game_mode),
    player_name: asString(raw.player_name),
    race_room_user_id: asNumber(raw.race_room_user_id),
    recorded_at: asString(raw.recorded_at),
    le_layout_name: asString(raw.le_layout_name),
    car_class_id: asNumber(raw.car_class_id),
    car_class_name: asString(raw.car_class_name),
    le_id: asNumber(raw.le_id),
    track_name: asString(raw.track_name),
    track_layout_name: asString(raw.track_layout_name),
    car_name: asString(raw.car_name),
    car_class_name_table: asString(raw.car_class_name_table),
    previous_best_ms: asNumber(raw.previous_best_ms),
    best_lap_time_ms: asNumber(raw.best_lap_time_ms),
    pb_lap_event_id: asNumber(raw.pb_lap_event_id),
  };
}

function toPbEmbedData(row: PbAnnouncementRow): PbEmbedData | null {
  if (!row.guild_id || !row.channel_id || !row.message_id || !row.lap_id) return null;
  if (row.lap_time_ms === null || row.race_room_user_id === null || !row.recorded_at) {
    return null;
  }

  const isCurrentPbLap = row.pb_lap_event_id !== null && row.le_id !== null && row.pb_lap_event_id === row.le_id;
  const previousBestMs = isCurrentPbLap ? row.previous_best_ms : null;
  const deltaMs =
    isCurrentPbLap && previousBestMs !== null ? previousBestMs - row.lap_time_ms : null;

  if (row.pb_lap_event_id !== null && row.le_id !== null && row.pb_lap_event_id !== row.le_id) {
    console.warn(
      `PB announcement lap_id ${row.lap_id} is not the current PB lap_event for ` +
        `${row.guild_id}/${row.discord_user_id} track=${row.track_id}/${row.layout_id} car=${row.car_id}; ` +
        `emitting delta as null to avoid wrong "first PB"/delta.`,
    );
  }

  return {
    guildId: row.guild_id,
    discordUserId: row.discord_user_id,
    lapId: row.lap_id,
    trackId: row.track_id,
    layoutId: row.layout_id,
    trackName: row.track_name ?? 'Unknown track',
    layoutName: row.track_layout_name ?? row.le_layout_name ?? 'Unknown layout',
    carId: row.car_id,
    carClassId: row.car_class_id ?? 0,
    carName: row.car_name ?? 'Unknown car',
    carClassName: row.car_class_name_table ?? row.car_class_name ?? 'Unknown class',
    lapTimeMs: row.lap_time_ms,
    previousBestMs,
    deltaMs,
    sessionType: row.session_type ?? 'Unknown',
    gameMode: row.game_mode ?? undefined,
    playerName: row.player_name ?? 'Unknown driver',
    raceRoomUserId: row.race_room_user_id,
    recordedAt: row.recorded_at,
  };
}

function normalizeRaceRow(raw: Record<string, unknown>): RaceDbRow {
  return {
    id: asNumber(raw.id) ?? 0,
    guild_id: asString(raw.guild_id) ?? '',
    game_mode: asString(raw.game_mode) ?? '',
    track_id: asNumber(raw.track_id) ?? 0,
    layout_id: asNumber(raw.layout_id) ?? 0,
    track_name: asString(raw.track_name),
    layout_name: asString(raw.layout_name),
    session_laps: asNumber(raw.session_laps) ?? 0,
    started_at: asString(raw.started_at) ?? '',
    participant_count: asNumber(raw.participant_count) ?? 0,
  };
}

function normalizeParticipantRow(raw: Record<string, unknown>): RaceParticipantDbRow {
  return {
    race_id: asNumber(raw.race_id) ?? 0,
    display_name: asString(raw.display_name),
    player_name: asString(raw.player_name),
    car_name: asString(raw.car_name),
    car_class_name: asString(raw.car_class_name),
    start_position: asNumber(raw.start_position),
    finish_position: asNumber(raw.finish_position),
    finish_status: asString(raw.finish_status),
    best_lap_ms: asNumber(raw.best_lap_ms),
    total_time_ms: asNumber(raw.total_time_ms),
    incident_points: asNumber(raw.incident_points),
    max_incident_points: asNumber(raw.max_incident_points),
  };
}

function firstReadable(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed && !/^unknown\b/i.test(trimmed)) return trimmed;
  }
  return 'Unknown';
}

function toRaceEmbedData(
  race: RaceDbRow,
  participants: RaceParticipantDbRow[],
): RaceEmbedData {
  return {
    guildId: race.guild_id,
    raceId: race.id,
    gameMode: race.game_mode,
    trackName: race.track_name ?? '',
    layoutName: race.layout_name ?? '',
    sessionLaps: race.session_laps,
    startedAt: race.started_at,
    participantCount: Math.max(race.participant_count, participants.length),
    participants: participants.map((row) => ({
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
    })),
  };
}

async function migratePbAnnouncements(
  botDir: string,
  token: string,
  dryRun: boolean,
): Promise<{ edited: number; skipped: number; failed: number }> {
  const trackedSql = `
SELECT
  pa.guild_id, pa.channel_id, pa.discord_user_id, pa.track_id, pa.layout_id, pa.car_id,
  pa.message_id, pa.lap_id,
  le.id AS le_id, le.lap_time_ms, le.session_type, le.game_mode, le.player_name,
  le.race_room_user_id, le.recorded_at, le.layout_name AS le_layout_name,
  le.car_class_id, le.car_class_name,
  t.name AS track_name, t.layout_name AS track_layout_name,
  c.name AS car_name, c.class_name AS car_class_name_table,
  pb.previous_best_ms, pb.best_lap_time_ms, pb.lap_event_id AS pb_lap_event_id
FROM pb_announcements pa
LEFT JOIN lap_events le ON le.lap_id = pa.lap_id
LEFT JOIN tracks t ON t.track_id = pa.track_id AND t.layout_id = pa.layout_id
LEFT JOIN cars c ON c.model_id = pa.car_id AND c.class_id = le.car_class_id
LEFT JOIN personal_bests pb
  ON pb.guild_id = pa.guild_id
 AND pb.discord_user_id = pa.discord_user_id
 AND pb.track_id = pa.track_id
 AND pb.layout_id = pa.layout_id
 AND pb.car_id = pa.car_id
ORDER BY pa.guild_id, pa.channel_id, pa.message_id`.replace(/\n/g, ' ');

  // Also migrate historical fresh-post PB messages that are no longer the tracked
  // announcement for their combo (e.g. replaced when the edit window was exceeded).
  const postsSql = `
SELECT
  ap.guild_id, ap.channel_id, ap.discord_user_id, le.track_id, le.layout_id, le.car_id,
  ap.message_id, ap.lap_id,
  le.id AS le_id, le.lap_time_ms, le.session_type, le.game_mode, le.player_name,
  le.race_room_user_id, le.recorded_at, le.layout_name AS le_layout_name,
  le.car_class_id, le.car_class_name,
  t.name AS track_name, t.layout_name AS track_layout_name,
  c.name AS car_name, c.class_name AS car_class_name_table,
  pb.previous_best_ms, pb.best_lap_time_ms, pb.lap_event_id AS pb_lap_event_id
FROM announcement_posts ap
LEFT JOIN pb_announcements pa
  ON pa.guild_id = ap.guild_id AND pa.channel_id = ap.channel_id AND pa.message_id = ap.message_id
LEFT JOIN lap_events le ON le.lap_id = ap.lap_id
LEFT JOIN tracks t ON t.track_id = le.track_id AND t.layout_id = le.layout_id
LEFT JOIN cars c ON c.model_id = le.car_id AND c.class_id = le.car_class_id
LEFT JOIN personal_bests pb
  ON pb.guild_id = ap.guild_id
 AND pb.discord_user_id = ap.discord_user_id
 AND pb.track_id = le.track_id
 AND pb.layout_id = le.layout_id
 AND pb.car_id = le.car_id
WHERE pa.message_id IS NULL
ORDER BY ap.posted_at`.replace(/\n/g, ' ');

  const trackedRows = extractRows<Record<string, unknown>>(runWranglerJson(botDir, trackedSql)).map(normalizePbRow);
  const postRows = extractRows<Record<string, unknown>>(runWranglerJson(botDir, postsSql)).map(normalizePbRow);

  const seen = new Set<string>();
  const rows: PbAnnouncementRow[] = [];
  for (const row of [...trackedRows, ...postRows]) {
    const key = `${row.channel_id}:${row.message_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }

  console.log(
    `Found ${rows.length} PB announcement message(s) (${trackedRows.length} tracked, ${postRows.length} historical).`,
  );

  let edited = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows) {
    const embedData = toPbEmbedData(row);
    if (!embedData) {
      console.warn(`Skipping PB announcement ${row.guild_id}/${row.channel_id}/${row.message_id}: missing required data.`);
      skipped++;
      continue;
    }

    const body = JSON.stringify({ embeds: [buildPbEmbed(embedData)] });
    if (dryRun) {
      console.log(`[dry-run] would edit PB ${row.guild_id}/${row.channel_id}/${row.message_id} lap=${row.lap_id}`);
      edited++;
      continue;
    }

    const result = await discordPatch(token, row.channel_id, row.message_id, body);
    if (result.ok) {
      edited++;
      console.log(`Edited PB ${row.channel_id}/${row.message_id}`);
    } else if (result.status === 404) {
      skipped++;
      console.warn(`PB message missing (404): ${row.channel_id}/${row.message_id}`);
    } else {
      failed++;
      console.error(`Failed PB edit ${row.channel_id}/${row.message_id}: ${result.status} ${result.body.slice(0, 200)}`);
    }

    await sleep(DELAY_BETWEEN_EDITS_MS);
  }

  return { edited, skipped, failed };
}

async function migrateRacePosts(
  botDir: string,
  token: string,
  dryRun: boolean,
): Promise<{ edited: number; skipped: number; failed: number }> {
  const postsSql = `SELECT race_id, guild_id, channel_id, message_id FROM race_posts ORDER BY race_id, channel_id`.replace(/\n/g, ' ');
  const posts = extractRows<Record<string, unknown>>(runWranglerJson(botDir, postsSql)).map((raw) => ({
    race_id: asNumber(raw.race_id) ?? 0,
    guild_id: asString(raw.guild_id) ?? '',
    channel_id: asString(raw.channel_id) ?? '',
    message_id: asString(raw.message_id) ?? '',
  })) as RacePostDbRow[];

  console.log(`Found ${posts.length} race post(s).`);
  if (posts.length === 0) return { edited: 0, skipped: 0, failed: 0 };

  const raceIds = Array.from(new Set(posts.map((p) => p.race_id))).filter((id) => id > 0);
  const raceMap = new Map<number, RaceDbRow>();
  const participantsMap = new Map<number, RaceParticipantDbRow[]>();

  // Query races and participants in chunks to avoid huge IN clauses.
  const chunkSize = 100;
  for (let i = 0; i < raceIds.length; i += chunkSize) {
    const chunk = raceIds.slice(i, i + chunkSize);
    const inList = chunk.join(',');

    const racesSql = `SELECT id, guild_id, game_mode, track_id, layout_id, track_name, layout_name, session_laps, started_at, participant_count FROM races WHERE id IN (${inList})`;
    const raceRows = extractRows<Record<string, unknown>>(runWranglerJson(botDir, racesSql)).map(normalizeRaceRow);
    for (const race of raceRows) raceMap.set(race.id, race);

    const participantsSql = `
SELECT rp.race_id, rp.start_position, rp.finish_position, rp.finish_status,
       rp.best_lap_ms, rp.total_time_ms, rp.incident_points, rp.max_incident_points,
       rp.player_name,
       COALESCE(u.display_name, u.player_name, rp.player_name) AS display_name,
       c.name AS car_name, c.class_name AS car_class_name
FROM race_participants rp
LEFT JOIN users u ON u.guild_id = rp.guild_id AND u.discord_user_id = rp.discord_user_id
LEFT JOIN cars c ON c.model_id = rp.car_id AND c.class_id = rp.car_class_id
WHERE rp.race_id IN (${inList})
ORDER BY rp.id ASC`.replace(/\n/g, ' ');

    const participantRows = extractRows<Record<string, unknown>>(runWranglerJson(botDir, participantsSql)).map(normalizeParticipantRow);
    for (const row of participantRows) {
      const list = participantsMap.get(row.race_id) ?? [];
      list.push(row);
      participantsMap.set(row.race_id, list);
    }
  }

  let edited = 0;
  let skipped = 0;
  let failed = 0;

  for (const post of posts) {
    const race = raceMap.get(post.race_id);
    if (!race) {
      console.warn(`Skipping race post ${post.channel_id}/${post.message_id}: race ${post.race_id} not found.`);
      skipped++;
      continue;
    }

    const participants = participantsMap.get(post.race_id) ?? [];
    const embedData = toRaceEmbedData(race, participants);
    const body = JSON.stringify({ embeds: [buildRaceEmbed(embedData)] });

    if (dryRun) {
      console.log(`[dry-run] would edit race ${race.id} ${post.channel_id}/${post.message_id} participants=${participants.length}`);
      edited++;
      continue;
    }

    const result = await discordPatch(token, post.channel_id, post.message_id, body);
    if (result.ok) {
      edited++;
      console.log(`Edited race ${race.id} ${post.channel_id}/${post.message_id}`);
    } else if (result.status === 404) {
      skipped++;
      console.warn(`Race message missing (404): ${post.channel_id}/${post.message_id}`);
    } else {
      failed++;
      console.error(`Failed race edit ${post.channel_id}/${post.message_id}: ${result.status} ${result.body.slice(0, 200)}`);
    }

    await sleep(DELAY_BETWEEN_EDITS_MS);
  }

  return { edited, skipped, failed };
}

async function main(): Promise<void> {
  const { dryRun } = parseArgs(process.argv.slice(2));
  const botDir = path.resolve(__dirname, '..', '..'); // .build/scripts -> bot
  // When running from ts source via ts-node? unlikely; but also support running from bot/scripts
  const resolvedBotDir = fs.existsSync(path.join(botDir, 'wrangler.local.toml'))
    ? botDir
    : path.resolve(process.cwd());

  const token = process.env.DISCORD_BOT_TOKEN ?? readDevVarsToken(resolvedBotDir);
  if (!token && !dryRun) {
    console.error('DISCORD_BOT_TOKEN is required for non-dry-run (env var or bot/.dev.vars).');
    process.exit(1);
  }

  console.log(`Starting embed migration${dryRun ? ' (dry-run)' : ''}...`);
  console.log(`Using bot dir: ${resolvedBotDir}`);

  const pb = await migratePbAnnouncements(resolvedBotDir, token ?? '', dryRun);
  console.log(`PB announcements: edited=${pb.edited} skipped=${pb.skipped} failed=${pb.failed}`);

  const races = await migrateRacePosts(resolvedBotDir, token ?? '', dryRun);
  console.log(`Race posts: edited=${races.edited} skipped=${races.skipped} failed=${races.failed}`);

  const totalFailed = pb.failed + races.failed;
  if (totalFailed > 0) {
    console.error(`Migration completed with ${totalFailed} failure(s).`);
    process.exit(1);
  }

  console.log('Migration completed successfully.');
}

main().catch((error: unknown) => {
  console.error('Migration failed', error instanceof Error ? error.message : error);
  process.exit(1);
});
