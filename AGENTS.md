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
  Never deploy the tracked `wrangler.toml`.
- `GET /health` reports `discordPublicKeyConfigured` and
  `discordBotTokenConfigured`.
- Remote D1 commands use `--config wrangler.local.toml`.
- Bot-token-protected admin HTTP endpoints: `POST /admin/races/rerender`,
  `POST /admin/plugin-release`.

## Context hygiene

- Do not read `node_modules/`, `bin/`, `obj/`, `.build/`, `.wrangler/`,
  `.git/`, or `dist/*.dll` / `dist/*.pdb`.
- Prefer targeted `grep` and small `read` ranges over whole-file dumps.
- Do not paste large command output. Redirect long-running output (for example
  `wrangler tail`) to a file and read only the last lines.
- Use a focused test, query, or endpoint check instead of re-reading large files.
- Start a new session when switching between plugin, bot, and docs work.

## Product scope and durable decisions

### Multi-server isolation

- One bot instance can serve multiple Discord guilds. Guild data is isolated:
  channels, settings, users, consents, laps, PBs, races, and announcement
  tracking are scoped by `guild_id`.
- One plugin install can hold multiple named tokens for the same Worker URL.
  Each valid lap/race upload is sent once per configured token.

### PB tracking (working)

- RaceRoom only. PB uploads come from `POST /api/laps` and are accepted only
  from RaceRoom **Leaderboard Challenge** sessions (`GameMode=1`). Other modes
  (including test drive, track day, AI, multiplayer/ranked race) are ignored
  for PB uploads.
- Plugin sends one lap upload per valid completed lap per linked token.
- Worker authenticates by SHA-256 hashed bearer token, dedupes by `lapId`,
  computes PB by **Discord user + track/layout + car**, stores the lap, and
  posts/edits PB embeds in configured announcement channels.
- Ties are not PBs. A first recorded lap is a PB with no previous best.
- PB embeds are rich embeds only; no screenshots/files/replay uploads.
- `/channels add/remove/list` configure PB announcement channels. If none are
  configured, PBs are stored silently.
- `/settings edit <on|off>` and `/settings window <0-20>` control PB message
  editing. Editing is tracked per channel, Discord user, and track/layout/car
  combo. Edits do not increment the window; a deleted tracked message causes a
  new post.
- User commands: `/connect` issues a one-time consent/link token; `/disconnect`
  revokes future uploads but keeps history; `/forgetme` revokes and deletes the
  user's stored link, laps, PBs, race results, consent records, and announcement
  tracking for that guild, and re-renders/removes affected race posts.
- Lookup commands: `/pb`, `/leaderboard`, `/mylaps`, `/tracks`, `/cars`,
  `/classes`. PB/leaderboard output shows names; internal IDs remain for
  dedupe/PB keys/edit tracking.

### Race tracking (working)

- Race results are RaceRoom only, from community (`GameMode=5`) and ranked
  (`GameMode=6`) **Race** sessions. Each connected member's plugin uploads its
  own result to `POST /api/races`.
- Race correlation currently uses game mode, track/layout, lap count, and start
  time (within ten minutes). The first upload creates the race post; later
  uploads upsert that member's result and edit the same message.
- Race reports are embeds only. There is intentionally no `/races` command.
- Total race time is omitted unless the driver finished and every lap was
  observed; lap-based races also require the full advertised distance.
- Finish status uses the RaceRoom enum: `1` Finished, `2` DNF, `3` DNQ, `4`
  DNS, `5` DQ. Only Finished emits immediately; other terminal statuses wait
  for the final classification after checkered.
- Start position is the last grid slot before the local car starts moving; it
  must not follow live position changes after the start.
- Incident points are stored only for the local car; RaceRoom does not expose
  rival incident counts.
- Race channels: `/racechannels add/remove/list`. If configured, races go only
  to race channels; otherwise they fall back to PB announcement channels.

### Plugin release announcements (working)

- Plugin release notes live in `bot/release-notes.json`. Bump
  `bot/release-notes.json` and the plugin `AssemblyInfo.cs` together, and
  publish the matching plugin build before deploying.
- Release announcements are manual and at-will, not deploy-triggered. Discord
  admins use `/post-release` (Manage Guild). The bot-token-protected HTTP
  fallback is `POST /admin/plugin-release`.
- Admins may post/re-post the same bundled version whenever they choose (for
  example after changing release channels). Posting creates a new announcement;
  it is not blocked by prior announcement history.
- Release channels: `/releasechannels add/remove/list`. If configured, release
  announcements go only to release channels; otherwise they fall back to PB
  announcement channels. They never use race channels.

## Current snapshot (update or remove when stale)

- Stable: plugin v1.1.2 released; PB tracking and race reporting are working;
  release-channel routing exists.
- Stable: manual at-will plugin release announcements. `/post-release`
  (Manage Guild) and bot-token-protected `POST /admin/plugin-release` both
  post/re-post the bundled `bot/release-notes.json` version; deploy does not
  auto-announce. Code/docs/tests are committed, global commands registered, and
  Worker deployed.
- In progress: v1.2.0 split-aware race correlation (Variant B) implemented in
  code. Plugin captures green-start and finish field fingerprints; bot stores
  `start_field_fingerprint` (migration `007_race_start_fingerprint.sql`),
  classifies matches as both/one/split/inconclusive, merges on either-side match,
  keeps confirmed splits as separate race records, and falls back safely for
  missing evidence. Needs D1 migration, bot deploy, plugin release, and live
  validation.
