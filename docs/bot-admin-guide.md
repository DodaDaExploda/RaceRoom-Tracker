# Bot admin guide

The bot is a free Cloudflare Worker using D1. It does not need a VM or an always-on home machine. There is no shared hosted instance in this repository: each server admin deploys their own Worker and Discord application.

## 1. Discord setup

1. Create an application at <https://discord.com/developers/applications>.
2. Create a bot and copy the bot token.
3. Under **OAuth2 -> URL Generator**, select:
   - Scopes: `bot`, `applications.commands`
   - Bot permissions: **Send Messages**, **Embed Links**
4. Invite the bot to your server with the generated URL.
5. Copy the application ID and public key.

Admins who run `/channels`, `/racechannels`, `/releasechannels`, `/settings`, or `/post-release` need Discord's **Manage Server** permission.

## 2. Cloudflare setup

Prerequisites: a free Cloudflare account and Wrangler.

From the `bot/` directory:

```powershell
npm install
```

On machines where the `npm` shim is awkward, run:

```powershell
node 'D:\Program Files\NodeJS\node_modules\npm\bin\npm-cli.js' install
```

Create the D1 database:

```powershell
npm run db:create
```

Copy the returned `database_id` into `bot/wrangler.toml`. Leave the `[vars]` section empty; Discord values are set as Worker secrets below.

Apply the schema:

```powershell
npm run db:init:remote
```

For databases created before editable announcements and leaderboard-only filtering, run the one-time migration instead (do not run it twice). Apply it **before deploying the updated Worker**, otherwise lap uploads will fail because the new code expects the `game_mode` column:

```powershell
npm run db:migrate:remote
```

Databases upgraded from v1.0.2 also need the names/classes migration once. Apply it before deploying the updated Worker:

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

If you are enabling the leaderboard-only rule on an existing database, back up D1 and then rebuild PBs from leaderboard laps only. Old rows have no game mode and are excluded:

```powershell
npm run db:rebuild-pbs:remote
```

Set all three Discord values as Worker secrets:

```powershell
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put DISCORD_APPLICATION_ID
npx wrangler secret put DISCORD_BOT_TOKEN
```

Secrets stay attached to the Worker across deploys. Putting the Public Key or Application ID only in `[vars]` can leave autocomplete and interaction verification broken if you deploy with another config file.

Deploy:

```powershell
npm run deploy
```

You will get a URL like `https://simhub-laptimer-bot.<account>.workers.dev`.

After a successful deploy, the Worker URL is ready. Plugin release announcements are not posted automatically. Admins post them manually with `/post-release` in Discord (or the bot-token-protected `POST /admin/plugin-release` endpoint). The bundled version in `bot/release-notes.json` can be posted at will, including re-posting the same version after changing release channels. Announcements go to configured plugin update channels, falling back to announcement channels when a server has none. Bump `release-notes.json` and the plugin's `AssemblyInfo.cs` together, and publish the matching plugin build before deploying.

## 3. Configure Discord interactions

In the Discord application settings, set **Interactions Endpoint URL** to:

```text
https://simhub-laptimer-bot.<account>.workers.dev/interactions
```

Register slash commands from the `bot/` directory:

```powershell
$env:DISCORD_BOT_TOKEN = "your bot token"
$env:DISCORD_APPLICATION_ID = "your application id"
$env:DISCORD_GUILD_ID = "your guild id"  # optional, for instant guild commands
npm run register:commands
```

If the `npm` shim is awkward, use `node 'D:\Program Files\NodeJS\node_modules\npm\bin\npm-cli.js' run register:commands` instead.

## 4. Announcement channels

Use `/channels add #channel` to add one or more channels. All channels receive every new PB. If no channels are configured, PBs are stored silently.

Commands:

| Command | Purpose |
| --- | --- |
| `/channels add <#channel>` | Add an announcement channel (admin only) |
| `/channels remove <#channel>` | Remove an announcement channel (admin only) |
| `/channels list` | List configured channels |

Admins can control whether new PBs edit an existing announcement or create a new message:

| Command | Purpose |
| --- | --- |
| `/settings edit <on\|off>` | Enable or disable editing previous PB messages (default on) |
| `/settings window <0-20>` | New PB posts allowed before editing stops (default 3; 0 always posts new) |
| `/settings show` | Show current settings |

Editing is tracked per channel, Discord user, and track/layout/car combo. A new post in that channel counts toward the window; an edit does not. If a stored message was deleted, the bot posts a new one.

## 5. Race result channels

Race results go to the announcement channels by default. Use `/racechannels add #channel` to send them somewhere else; when at least one race channel is configured, race results no longer use the announcement channels. PB announcements always use `/channels`.

| Command | Purpose |
| --- | --- |
| `/racechannels add <#channel>` | Add a race result channel (admin only) |
| `/racechannels remove <#channel>` | Remove a race result channel (admin only) |
| `/racechannels list` | Show race channels and the announcement fallback |

## 6. Plugin update channels

Plugin update announcements go to the announcement channels by default. Use `/releasechannels add #channel` to send them somewhere else; when at least one plugin update channel is configured, updates no longer use the announcement channels. PB and race channels are unchanged.

| Command | Purpose |
| --- | --- |
| `/releasechannels add <#channel>` | Add a plugin update channel (admin only) |
| `/releasechannels remove <#channel>` | Remove a plugin update channel (admin only) |
| `/releasechannels list` | Show plugin update channels and the announcement fallback |

### Posting a plugin release

Run `/post-release` to announce the bundled plugin version to every server that has a plugin update or announcement channel configured. Admins can run it at any time, including re-posting the same bundled version after changing release channels.

| Command | Purpose |
| --- | --- |
| `/post-release` | Announce the bundled plugin release (admin only) |

The same action is available as a bot-token-protected HTTP endpoint:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://simhub-laptimer-bot.<account>.workers.dev/admin/plugin-release" `
  -Headers @{ Authorization = "Bearer $env:DISCORD_BOT_TOKEN" }
```

Each connected member's plugin uploads only its own result. The bot correlates uploads by game mode, track/layout, lap count, and race start time (within ten minutes), then edits one message per channel as more results arrive. Only RaceRoom community (`GameMode=5`) and ranked (`GameMode=6`) Race sessions are accepted. Race embeds show start position, finish position, the member's incident points and the server limit, best race lap, and total race time only when every lap was observed. Finish status is shown for DQ, DNF, DNQ, and DNS; a normal finish and an unknown legacy value are omitted.

If stored race data is corrected manually, rebuild the messages with the bot-token-protected admin endpoint:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://simhub-laptimer-bot.<account>.workers.dev/admin/races/rerender" `
  -Headers @{ Authorization = "Bearer $env:DISCORD_BOT_TOKEN" } `
  -ContentType "application/json" `
  -Body '{"raceIds":[1,2,3]}'
```

The same token protects `/admin/plugin-release`, which is normally called by `npm run deploy`.

## 6. User commands

| Command | Purpose |
| --- | --- |
| `/connect` | Show consent text and generate a one-time plugin link token |
| `/status` | Show link status and last upload |
| `/disconnect` | Revoke future uploads without deleting history |
| `/forgetme` | Revoke and delete all stored laps/PBs/race results/consent records for that guild |
| `/pb [track] [layout] [car] [class] [user]` | Show a personal best for a car or class (admin may query another user) |
| `/leaderboard [track] [layout] [car] [class] [top]` | Show top PBs for a car or class, with the car and class used for each time |
| `/mylaps [track] [layout] [car] [class] [limit]` | Show recent laps |
| `/tracks` | List known tracks and layouts |
| `/cars` | List known cars and classes |
| `/classes` | List known car classes |

Type part of a name instead of an ID, for example `track:bath layout:mountain car:m4` or `class:gt3`. Numeric IDs still work. Discord autocomplete suggests known names while you type; ambiguous text returns a short list instead of guessing. If both car and class are supplied, the car filter wins.

PB embeds and command output show names only. Internal IDs are still stored for deduplication, PB keys, and announcement editing.

The same bot instance can be invited to several Discord servers. Each server has its own announcement channels, users, consents, and PBs. Players can link one install of the plugin to several of those servers by adding multiple named tokens in the plugin settings; each lap is uploaded once per token.

The plugin uploads PB laps only from RaceRoom **Leaderboard Challenge** sessions. Test drive, track day, and AI sessions are ignored before they reach the Worker. Community and ranked **Race** sessions upload one result per connected member; the bot merges them.

## 7. Backups

Export D1 data periodically:

```powershell
npx --prefix bot wrangler d1 export simhub-laptimer-bot-db --remote --output backup.sql
```

## 8. Cost and limits

Discord bots and Cloudflare Workers/D1 both have free tiers suitable for this workload. The bot posts one small API request per valid lap or race result; no request is spent on invalid laps, duplicate lap IDs, or repeated edits beyond the consolidated race post.
