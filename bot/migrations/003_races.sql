-- Run once after 002_names_and_classes.sql. Fresh installs should use schema.sql instead.
-- Adds race-result consolidation and per-channel race messages.
-- Back up D1 before running this file.

CREATE TABLE IF NOT EXISTS race_channels (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS races (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  game_mode TEXT NOT NULL,
  track_id INTEGER NOT NULL,
  layout_id INTEGER NOT NULL,
  track_name TEXT,
  layout_name TEXT,
  session_laps INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  field_fingerprint TEXT,
  participant_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS race_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  race_id INTEGER NOT NULL,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  race_room_user_id INTEGER NOT NULL,
  player_name TEXT,
  car_number INTEGER,
  car_id INTEGER,
  car_class_id INTEGER,
  start_position INTEGER,
  finish_position INTEGER,
  finish_status TEXT,
  completed_laps INTEGER NOT NULL DEFAULT 0,
  best_lap_ms INTEGER,
  total_time_ms INTEGER,
  uploaded_at TEXT NOT NULL,
  UNIQUE (race_id, discord_user_id)
);

CREATE TABLE IF NOT EXISTS race_posts (
  race_id INTEGER NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  updated_at TEXT,
  PRIMARY KEY (race_id, channel_id)
);

CREATE INDEX IF NOT EXISTS idx_races_match ON races(guild_id, game_mode, track_id, layout_id, session_laps, started_at);
CREATE INDEX IF NOT EXISTS idx_race_participants_user ON race_participants(guild_id, discord_user_id);
CREATE INDEX IF NOT EXISTS idx_race_posts_race ON race_posts(race_id);
