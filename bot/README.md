# RaceRoom Tracker bot (Cloudflare Worker)

RaceRoom-only lap and race bot built with Cloudflare Workers + D1. No WebSocket gateway: Discord slash commands use interaction webhooks, and new personal bests and race results are posted with the Discord REST API. The SimHub plugin sends one `POST /api/laps` per valid completed lap and one `POST /api/races` per connected member's race result. There is no `sim` field anywhere in the API.

## Prerequisites

- A Cloudflare account with Workers and D1 access
- A Discord application and bot (Developer Portal)
- Node.js 17+ (the Worker runtime uses only standard `fetch` and Web Crypto)

## Install

From this `bot/` directory:

```powershell
npm install
```

If your `npm` executable is awkward to call (for example on the dev machine used for this project):

```powershell
node 'D:\Program Files\NodeJS\node_modules\npm\bin\npm-cli.js' install
```

## Configure `wrangler.toml`

The tracked `wrangler.toml` intentionally contains placeholders so it is safe to share. For your own deployment, copy it to an untracked `wrangler.local.toml` (already gitignored) and put the real values there:

```powershell
Copy-Item wrangler.toml wrangler.local.toml
```

1. Create the D1 database and copy the returned `database_id` into `wrangler.local.toml`:

   ```powershell
   npm run db:create
   ```

2. In the Discord Developer Portal, copy the application's **Public Key** and **Application ID** into `wrangler.local.toml`.

3. Set secrets (never put these in any TOML file):

   ```powershell
   npx wrangler secret put DISCORD_BOT_TOKEN
   npx wrangler secret put DISCORD_GUILD_ID  # optional: only for instant guild command registration
   ```

> **Do not deploy the tracked `wrangler.toml`.** Wrangler replaces the Worker's vars with the values in the config it deploys. Deploying the placeholder file overwrites `DISCORD_PUBLIC_KEY` with `REPLACE_WITH_YOUR_DISCORD_PUBLIC_KEY` (and deletes any same-named secret), so every interaction fails signature verification — slash commands and autocomplete then fail to load. `npm run deploy` uses `wrangler.local.toml` and refuses to run if it is missing or still contains placeholders.

## Apply the D1 schema

Local development:

```powershell
npm run db:init:local
```

Production (after `database_id` is set):

```powershell
npm run db:init:remote
```

Upgrading an existing database created before editable announcements / game-mode filtering requires the one-time migration instead:

```powershell
npm run db:migrate:remote
```

Databases upgraded from v1.0.2 also need the names/classes migration once:

```powershell
npm run db:migrate:names:remote
```

Databases upgraded to race-result support need the race migration once. Apply it before deploying the Worker that serves `/api/races`:

```powershell
npm run db:migrate:races:remote
```

Databases upgraded to incident points and release announcements need these migrations once. Apply them before deploying the Worker that reads the new columns and table:

```powershell
npm run db:migrate:incidents:remote
npm run db:migrate:releases:remote
npm run db:migrate:release-channels:remote
```

Databases upgraded for split-aware race correlation need the start-fingerprint migration once. Apply it before deploying the Worker that serves `/api/races` with Variant B correlation:

```powershell
npm run db:migrate:race-fingerprints:remote
```

The remote migration commands use `wrangler.local.toml`, so the real database ID in that file is the one that gets updated.

After enabling leaderboard-only uploads, back up D1 and rebuild PBs from allowed laps only:

```powershell
npm run db:rebuild-pbs:remote
```

## Register slash commands

Register globally, and optionally also to the guild given by `DISCORD_GUILD_ID` (guild commands update instantly):

```powershell
$env:DISCORD_BOT_TOKEN = "your bot token"
$env:DISCORD_APPLICATION_ID = "your application id"
$env:DISCORD_GUILD_ID = "your guild id"  # optional
npm run register:commands
```

## Run and deploy

```powershell
npm run dev
npm run deploy
```

`npm run deploy` uses the untracked `wrangler.local.toml`. Plugin release announcements are not posted automatically. After deploying, an admin can post the bundled release with `/post-release` in Discord, or via `POST /admin/plugin-release` with the Discord bot token. Admins may post the same bundled version again at will (for example after changing release channels). Bump `release-notes.json` and the plugin's `AssemblyInfo.cs` together, and publish the matching plugin build before deploying.

Point the Discord application's **Interactions Endpoint URL** at:

```text
https://<your-worker-domain>/interactions
```

Useful endpoints:

- `GET /health` → `{ "ok": true, "service": "simhub-laptimer-bot", "raceRoomOnly": true, "discordPublicKeyConfigured": true, "discordBotTokenConfigured": true }`
- `POST /interactions` → signed Discord interactions
- `POST /api/laps` → plugin lap uploads with `Authorization: Bearer <one-time-token>`
- `POST /api/races` → plugin race-result uploads with the same bearer token
- `POST /admin/races/rerender` → rebuild stored race messages; requires the Discord bot token
- `POST /admin/plugin-release` → announce/re-post the bundled plugin release at will; requires the Discord bot token

## Plugin flow

1. A user runs `/connect` in a server and receives a one-time token (consent version `v1`). The token is only shown once.
2. The user saves that token in the SimHub plugin. Each completed RaceRoom leaderboard challenge lap is sent as `POST /api/laps`.
3. The Worker hashes the token with SHA-256, looks up the active user, deduplicates by `lapId`, updates the personal best if the lap is faster, and posts or edits an embed in every channel configured with `/channels add`.
4. When the same member finishes a community or ranked Race session, the plugin sends that member's own result to `POST /api/races`.
5. Race uploads are matched by game mode, track/layout, lap count, and a start time within ten minutes. The first upload creates the race post; later uploads upsert that member's result and edit the same message.
6. Race embeds show start position, finish position, the member's incident points and the server limit, best race lap, and total race time when every lap was observed. DQ/DNF/DNQ/DNS statuses are shown; a normal finish is implied by the position. Admins can send races to separate channels with `/racechannels add`; otherwise the announcement channels are used. Plugin updates use `/releasechannels add` and fall back to the announcement channels.
7. Admins control PB message editing with `/settings edit` and `/settings window`.
8. `/pb`, `/leaderboard`, and `/mylaps` accept names or partial names with autocomplete; `/classes` lists known car classes. Class filtering uses each driver's best lap across cars in that class.
9. `/disconnect` revokes the token but keeps history. `/forgetme` deletes the link and all stored laps, PBs, race results, consent records, and announcement tracking for that user, and re-renders or removes affected race posts.

## Development checks

```powershell
npm run typecheck
npm test
```

Tests live in `../tests/bot/` and run with Vitest.
