# SimHub LapTimer (RaceRoom)

A small, RaceRoom-only SimHub plugin and Discord bot that tracks personal best lap times and posts new PBs as rich embeds.

Each Server or Server Admin runs their own bot instance: nothing is shared between installations, and the plugin contains no URLs, tokens, Discord IDs, or database IDs until the user configures it.

## Design

- Plugin: standard SimHub C# plugin (.NET Framework 4.8), RaceRoom only.
- Bot: TypeScript Cloudflare Worker + D1, hosted by whoever runs the bot. No PC needs to stay on.
- PB key: **Discord user + RaceRoom track/layout + car**. No sim field.
- Uploads: one small `POST /api/laps` per valid completed lap; no batching.
- Consent: users run `/connect`, review the consent text, and paste a one-time link token into the plugin.
- Announcements: rich embeds only; no screenshots, files, or replay uploads.

```text
RaceRoom -> SimHub plugin
          -> HTTPS POST /api/laps with Bearer link token
          -> Worker verifies consent, stores lap in D1
          -> Worker updates PB for (user, track/layout, car)
          -> Worker posts an embed to configured Discord channel(s)
```

## For players

1. Ask the Discord server admin to deploy the bot and add announcement channels with `/channels add`.
2. Download `SimHubLapTimer.Plugin.dll` from this repository's **Releases** (or `dist/` if using a source checkout).
3. Close SimHub, copy the DLL into the SimHub install directory, and start SimHub.
4. Open the **SimHub Lap Timer** settings page and set:
   - **Bot Base URL**: the Worker URL provided by the server admin
   - **Link Token**: the token from Discord `/connect`
   - **Enabled**: on
5. Click **Test Connection**, then drive a valid RaceRoom lap.

See [docs/install-plugin.md](docs/install-plugin.md) for details.

## For server admins

Deploy your own Worker and D1 database, create a Discord application/bot, register slash commands, and set the interactions URL. See:

- [Bot admin guide](docs/bot-admin-guide.md)
- [Bot source README](bot/README.md)
- [Privacy and consent](docs/privacy-and-consent.md)
- [Publishing a release](docs/publishing.md)

The Worker configuration in `bot/wrangler.toml` contains placeholders. Replace them with your own values before deploying. Never commit your bot token.

## Repository layout

```text
plugin/   C# SimHub plugin source
bot/      Cloudflare Worker source, schema, and deploy scripts
tests/    Worker/PB logic tests
docs/     Player, admin, and privacy guides
dist/     Published plugin DLL for Releases
```

## Development checks

```powershell
cd bot
npm install
npm run typecheck
npm test
```

## License

Public domain — see [LICENSE](LICENSE). Use, modify, and share it however you like.
