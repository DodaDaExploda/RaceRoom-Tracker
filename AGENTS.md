# Project instructions

RaceRoom Tracker: a RaceRoom-only SimHub plugin plus a Discord bot running on
Cloudflare Workers + D1. Keep bot and plugin changes separate where possible.

## Layout

- `plugin/` — .NET Framework 4.8 SimHub plugin source.
- `bot/` — TypeScript Cloudflare Worker, D1 schema, scripts.
- `tests/bot/` — Vitest tests for the Worker logic.
- `tests/plugin/` — console test harness for the plugin.
- `docs/` — player, admin, privacy, and publishing guides.
- `dist/` — tracked release DLL/PDB (do not edit by hand).

## Checks

```powershell
cd bot
npm run typecheck
npm test
```

Plugin tests: build `tests/plugin/RaceRoomTracker.Plugin.Tests.csproj` and run
the resulting executable. Run the bot checks after every bot change.

## Deploy and configuration

- Never commit real tokens, D1 IDs, guild IDs, or the Discord public key.
- `bot/wrangler.toml` is the shared template and must keep placeholders.
- Real deploy values live in the untracked `bot/wrangler.local.toml`.
  `npm run deploy` uses it and refuses to deploy if it is missing or still has
  `REPLACE_WITH`.
- `DISCORD_BOT_TOKEN` is a Cloudflare secret. `bot/.dev.vars` is local only.
- Deploying a plaintext var with the same name as a secret deletes the secret.
  This previously replaced the Discord public key with a placeholder and broke
  every slash command, so never deploy the tracked `wrangler.toml`.
- `GET /health` reports `discordPublicKeyConfigured` and
  `discordBotTokenConfigured`.
- Remote D1 commands use `--config wrangler.local.toml`. Bot-token-protected
  admin endpoints are `/admin/races/rerender` and `/admin/plugin-release`.

## Context hygiene

Large tool outputs are the main cause of repeated compaction and restarted
tasks. In this repository:

- Do not read `node_modules/`, `bin/`, `obj/`, `.build/`, `.wrangler/`,
  `.git/`, or `dist/*.dll` / `dist/*.pdb`.
- Prefer targeted `grep` and small `read` ranges over whole-file dumps.
- Do not paste entire command output. Redirect long-running output (for example
  `wrangler tail`) to a file and read only the last lines.
- Use a database query, a focused test, or a single endpoint check instead of
  re-reading large source files.
- Start a new session when switching between plugin, bot, and docs work.

## Durable decisions

- Race results are RaceRoom only (`GameMode=5` or `6`, `SessionType=Race`).
- Race reports are embeds only. There is intentionally no `/races` command.
- Total race time is omitted unless the driver finished and every lap was
  observed; lap-based races also require the full advertised distance.
- Race correlation currently uses game mode, track/layout, lap count, and start
  time (within ten minutes).
- Finish status uses the RaceRoom enum: `1` Finished, `2` DNF, `3` DNQ, `4`
  DNS, `5` DQ. Only Finished emits immediately; other terminal statuses wait
  for the final classification after checkered.
- Start position is the last grid slot before the local car starts moving; it
  must not follow live position changes after the start.
- Incident points are stored only for the local car; RaceRoom does not expose
  rival incident counts.
- Plugin release notes live in `bot/release-notes.json`. `npm run deploy`
  announces the bundled version once after a successful deploy. Announcements
  use `/releasechannels` when configured, otherwise the PB announcement
  channels; they never use the race channels.

## Current snapshot (update or remove when stale)

- Plugin `v1.1.2` is released with corrected finish statuses, local incident
  points, final-grid start-position capture, and a version label in settings.
- The bot stores incident points, waits for the final DQ/DNF classification,
  and announces plugin releases from `bot/release-notes.json`.
- Pending: race-split isolation variant B. Capture the field fingerprint at
  green and at finish, store both, and match when either side agrees. Requires
  a plugin release, a nullable `start_field_fingerprint` column migration, bot
  validation, and tests. Validate the current race reporting before starting.
