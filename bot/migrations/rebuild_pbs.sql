-- One-time PB rebuild after enabling leaderboard-only uploads.
-- Old lap_events rows have game_mode = NULL and are deliberately excluded.
-- Back up D1 before running this file.

DELETE FROM personal_bests;

WITH ranked AS (
  SELECT
    guild_id,
    discord_user_id,
    track_id,
    layout_id,
    car_id,
    lap_time_ms,
    id,
    recorded_at,
    ROW_NUMBER() OVER (
      PARTITION BY guild_id, discord_user_id, track_id, layout_id, car_id
      ORDER BY lap_time_ms ASC, recorded_at ASC, id ASC
    ) AS rn
  FROM lap_events
  WHERE game_mode = 'LeaderboardChallenge' AND is_valid = 1
)
INSERT INTO personal_bests (
  guild_id, discord_user_id, track_id, layout_id, car_id,
  best_lap_time_ms, lap_event_id, previous_best_ms, achieved_at
)
SELECT
  guild_id, discord_user_id, track_id, layout_id, car_id,
  lap_time_ms, id, NULL, recorded_at
FROM ranked
WHERE rn = 1;
