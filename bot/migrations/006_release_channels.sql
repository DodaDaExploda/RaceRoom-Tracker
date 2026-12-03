-- Run once after 005_plugin_releases.sql. Fresh installs should use schema.sql.
-- Plugin release announcements use these channels when configured, otherwise
-- they fall back to the PB announcement channels.

CREATE TABLE IF NOT EXISTS release_channels (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);
