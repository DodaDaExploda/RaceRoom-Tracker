-- Run once after 001_existing_db.sql. Fresh installs should use schema.sql instead.
-- Adds display names for layouts and car classes, plus snapshots on lap events.
-- Back up D1 before running this file.

ALTER TABLE tracks ADD COLUMN layout_name TEXT;
ALTER TABLE cars ADD COLUMN class_name TEXT;
ALTER TABLE lap_events ADD COLUMN layout_name TEXT;
ALTER TABLE lap_events ADD COLUMN car_class_name TEXT;

-- Backfill lookup tables from any laps uploaded by the newer plugin.
UPDATE tracks
SET layout_name = (
  SELECT le.layout_name
  FROM lap_events le
  WHERE le.track_id = tracks.track_id
    AND le.layout_id = tracks.layout_id
    AND le.layout_name IS NOT NULL
    AND le.layout_name <> ''
    AND le.layout_name NOT LIKE 'Unknown%'
  ORDER BY le.id DESC
  LIMIT 1
)
WHERE layout_name IS NULL;

UPDATE cars
SET class_name = (
  SELECT le.car_class_name
  FROM lap_events le
  WHERE le.car_class_id = cars.class_id
    AND le.car_class_name IS NOT NULL
    AND le.car_class_name <> ''
    AND le.car_class_name NOT LIKE 'Unknown%'
  ORDER BY le.id DESC
  LIMIT 1
)
WHERE class_name IS NULL;

CREATE INDEX IF NOT EXISTS idx_lap_events_class_combo ON lap_events(guild_id, track_id, layout_id, car_class_id);
