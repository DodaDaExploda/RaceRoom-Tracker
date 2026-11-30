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

Admins who run `/channels` need Discord's **Manage Server** permission.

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

## 5. User commands

| Command | Purpose |
| --- | --- |
| `/connect` | Show consent text and generate a one-time plugin link token |
| `/status` | Show link status and last upload |
| `/disconnect` | Revoke future uploads without deleting history |
| `/forgetme` | Revoke and delete all stored laps/PBs/consent records for that guild |
| `/pb [track] [layout] [car] [class] [user]` | Show a personal best for a car or class (admin may query another user) |
| `/leaderboard [track] [layout] [car] [class] [top]` | Show top PBs for a car or class, with the car and class used for each time |
| `/mylaps [track] [layout] [car] [class] [limit]` | Show recent laps |
| `/tracks` | List known tracks and layouts |
| `/cars` | List known cars and classes |
| `/classes` | List known car classes |

Type part of a name instead of an ID, for example `track:bath layout:mountain car:m4` or `class:gt3`. Numeric IDs still work. Discord autocomplete suggests known names while you type; ambiguous text returns a short list instead of guessing. If both car and class are supplied, the car filter wins.

PB embeds and command output show names only. Internal IDs are still stored for deduplication, PB keys, and announcement editing.

The same bot instance can be invited to several Discord servers. Each server has its own announcement channels, users, consents, and PBs. Players can link one install of the plugin to several of those servers by adding multiple named tokens in the plugin settings; each lap is uploaded once per token.

The current plugin uploads only RaceRoom **Leaderboard Challenge** laps. Race, test drive, track day, AI, and multiplayer laps are ignored before they reach the Worker.

## 6. Backups

Export D1 data periodically:

```powershell
npx --prefix bot wrangler d1 export simhub-laptimer --remote --output backup.sql
```

## 7. Cost and limits

Discord bots and Cloudflare Workers/D1 both have free tiers suitable for this workload. The bot posts one small API request per valid lap; no request is spent on invalid laps or duplicate lap IDs.
