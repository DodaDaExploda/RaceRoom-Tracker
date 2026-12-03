-- Run once after 004_incident_points.sql. Fresh installs should use schema.sql.
-- Records which plugin versions have already been announced so a repeated deploy
-- does not post the same release notes again.

CREATE TABLE IF NOT EXISTS plugin_releases (
  version TEXT PRIMARY KEY,
  announced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
