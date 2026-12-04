-- Run once after 006_release_channels.sql. Fresh installs should use schema.sql.
-- Adds the green-start field fingerprint for Variant B race split correlation.

ALTER TABLE races ADD COLUMN start_field_fingerprint TEXT;
