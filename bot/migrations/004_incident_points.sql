-- Run once after 003_races.sql. Fresh installs should use schema.sql instead.
-- Adds the uploading driver's RaceRoom incident points. RaceRoom exposes these
-- only for the local car, so each row carries its own driver's figures.
-- Both columns are nullable and -1 is stored as NULL (not reported).

ALTER TABLE race_participants ADD COLUMN incident_points INTEGER;
ALTER TABLE race_participants ADD COLUMN max_incident_points INTEGER;
