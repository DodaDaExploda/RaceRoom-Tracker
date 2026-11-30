CREATE TABLE IF NOT EXISTS guilds (
  guild_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS announcement_channels (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY,
  edit_enabled INTEGER NOT NULL DEFAULT 1,
  edit_window INTEGER NOT NULL DEFAULT 3
);

CREATE TABLE IF NOT EXISTS announcement_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  post_number INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  lap_id TEXT NOT NULL,
  posted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (guild_id, channel_id, post_number)
);

CREATE TABLE IF NOT EXISTS pb_announcements (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  track_id INTEGER NOT NULL,
  layout_id INTEGER NOT NULL,
  car_id INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  post_number INTEGER NOT NULL,
  lap_id TEXT NOT NULL,
  updated_at TEXT,
  PRIMARY KEY (guild_id, channel_id, discord_user_id, track_id, layout_id, car_id)
);

CREATE TABLE IF NOT EXISTS users (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  display_name TEXT,
  race_room_user_id INTEGER,
  player_name TEXT,
  link_token_hash TEXT NOT NULL UNIQUE,
  linked_at TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  consent_accepted_at TEXT NOT NULL,
  revoked_at TEXT,
  last_upload_at TEXT,
  PRIMARY KEY (guild_id, discord_user_id)
);

CREATE TABLE IF NOT EXISTS tracks (
  track_id INTEGER NOT NULL,
  layout_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  layout_name TEXT,
  PRIMARY KEY (track_id, layout_id)
);

CREATE TABLE IF NOT EXISTS cars (
  model_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  class_name TEXT,
  PRIMARY KEY (model_id, class_id)
);

CREATE TABLE IF NOT EXISTS lap_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  lap_id TEXT NOT NULL UNIQUE,
  track_id INTEGER NOT NULL,
  layout_id INTEGER NOT NULL,
  layout_name TEXT,
  car_id INTEGER NOT NULL,
  car_class_id INTEGER NOT NULL,
  car_class_name TEXT,
  lap_time_ms INTEGER NOT NULL,
  is_valid INTEGER NOT NULL DEFAULT 1,
  session_type TEXT,
  game_mode TEXT,
  player_name TEXT,
  race_room_user_id INTEGER,
  recorded_at TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS personal_bests (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  track_id INTEGER NOT NULL,
  layout_id INTEGER NOT NULL,
  car_id INTEGER NOT NULL,
  best_lap_time_ms INTEGER NOT NULL,
  lap_event_id INTEGER NOT NULL,
  previous_best_ms INTEGER,
  achieved_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, discord_user_id, track_id, layout_id, car_id)
);

CREATE TABLE IF NOT EXISTS consent_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_lap_events_user ON lap_events(guild_id, discord_user_id);
CREATE INDEX IF NOT EXISTS idx_lap_events_combo ON lap_events(track_id, layout_id, car_id, lap_time_ms);
CREATE INDEX IF NOT EXISTS idx_pb_combo ON personal_bests(track_id, layout_id, car_id, best_lap_time_ms);
CREATE INDEX IF NOT EXISTS idx_announcement_posts_channel ON announcement_posts(guild_id, channel_id, post_number);
CREATE INDEX IF NOT EXISTS idx_lap_events_game_mode ON lap_events(guild_id, game_mode);
CREATE INDEX IF NOT EXISTS idx_pb_announcements_user ON pb_announcements(guild_id, discord_user_id);
