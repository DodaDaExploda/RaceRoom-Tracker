-- Run once on databases created before editable announcements / game-mode filtering.
-- Fresh installs should use schema.sql instead.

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

CREATE INDEX IF NOT EXISTS idx_announcement_posts_channel ON announcement_posts(guild_id, channel_id, post_number);
CREATE INDEX IF NOT EXISTS idx_pb_announcements_user ON pb_announcements(guild_id, discord_user_id);

ALTER TABLE lap_events ADD COLUMN game_mode TEXT;
CREATE INDEX IF NOT EXISTS idx_lap_events_game_mode ON lap_events(guild_id, game_mode);
