# SimHub LapTimer (RaceRoom)

A small, RaceRoom-only SimHub plugin and Discord bot that tracks personal best lap times and posts new PBs as rich embeds.

Each Server or Server Admin runs their own bot instance: nothing is shared between installations, and the plugin contains no URLs, tokens, Discord IDs, or database IDs until the user configures it.

## Design

- Plugin: standard SimHub C# plugin (.NET Framework 4.8), RaceRoom only.
- Bot: TypeScript Cloudflare Worker + D1, hosted by whoever runs the bot. No PC needs to stay on.
- PB key: **Discord user + RaceRoom track/layout + car**. No sim field.
- Uploads: one small `POST /api/laps` per valid completed lap **per linked server**; no batching.
- Consent: users run `/connect`, review the consent text, and paste a one-time link token into the plugin.
- Multi-server: one plugin install can hold several named tokens. Add, rename, or remove them at any time.
- Announcements: rich embeds only; no screenshots, files, or replay uploads. Admins can allow the bot to edit a user's previous PB message instead of posting a new one.
- Session filter: only RaceRoom **Leaderboard Challenge** laps are uploaded; race, test drive, track day and AI sessions are ignored.

```text
RaceRoom -> SimHub plugin (one Bot Base URL, N named tokens)
          -> HTTPS POST /api/laps once per token with Bearer link token
          -> Worker verifies consent, stores lap in D1 (isolated by guild_id)
          -> Worker updates PB for (user, track/layout, car)
          -> Worker posts or edits an embed in configured Discord channel(s)
```

All tokens must be from the same Worker URL. Discord data stays isolated per server, so the same
lap can update separate PBs in each linked server.

## For players

1. Ask the Discord server admin to deploy the bot and add announcement channels with `/channels add`.
2. Download `SimHubLapTimer.Plugin.dll` from this repository's **Releases** (or `dist/` if using a source checkout).
3. Close SimHub, copy the DLL into the SimHub install directory, and start SimHub.
4. Open the **SimHub Lap Timer** settings page and set:
   - **Bot Base URL**: the Worker URL provided by the server admin
   - **Linked Discord servers**: click **Add server** for each `/connect` token, and give each one a name you recognise
   - **Enabled**: on
5. Click **Test all servers**, then drive a valid RaceRoom **Leaderboard Challenge** lap. Each configured server receives the lap. Other RaceRoom game modes are ignored.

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

Build `tests/plugin/SimHubLapTimer.Plugin.Tests.csproj` and run the resulting `.exe` to check token migration, multi-server upload behavior, and leaderboard-only mode filtering. See [multi-server testing](docs/multiserver-testing.md).

```powershell
cd bot
npm install
npm run typecheck
npm test
```

## License

Public domain — see [LICENSE](LICENSE). Use, modify, and share it however you like.
