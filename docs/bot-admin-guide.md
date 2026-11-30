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

Copy the returned `database_id` into `bot/wrangler.toml`. Then put your Discord **Public Key** and **Application ID** into the `[vars]` section of the same file.

Apply the schema:

```powershell
npm run db:init:remote
```

Set the bot token as a secret:

```powershell
npx wrangler secret put DISCORD_BOT_TOKEN
```

`DISCORD_PUBLIC_KEY` and `DISCORD_APPLICATION_ID` are plain vars in `wrangler.toml`, not secrets.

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

## 5. User commands

| Command | Purpose |
| --- | --- |
| `/connect` | Show consent text and generate a one-time plugin link token |
| `/status` | Show link status and last upload |
| `/disconnect` | Revoke future uploads without deleting history |
| `/forgetme` | Revoke and delete all stored laps/PBs/consent records for that guild |
| `/pb [track] [layout] [car] [user]` | Show a personal best (admin may query another user) |
| `/leaderboard [track] [layout] [car] [top]` | Show top PBs for a track/car combination |
| `/mylaps [track] [layout] [car] [limit]` | Show recent laps |
| `/tracks` | List known tracks/layouts |
| `/cars` | List known cars/classes |

Track, layout, and car values are numeric RaceRoom IDs from the plugin. Autocomplete is populated from laps already recorded.

The same bot instance can be invited to several Discord servers. Each server has its own announcement channels, users, consents, and PBs. Players can link one install of the plugin to several of those servers by adding multiple named tokens in the plugin settings; each lap is uploaded once per token.

## 6. Backups

Export D1 data periodically:

```powershell
npx --prefix bot wrangler d1 export simhub-laptimer --remote --output backup.sql
```

## 7. Cost and limits

Discord bots and Cloudflare Workers/D1 both have free tiers suitable for this workload. The bot posts one small API request per valid lap; no request is spent on invalid laps or duplicate lap IDs.
