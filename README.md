# RaceRoom Tracker

A small, RaceRoom-only SimHub plugin and Discord bot that tracks personal best lap times, posts new PBs as rich embeds, and consolidates connected members' results from community and ranked races.

Each Server or Server Admin runs their own bot instance: nothing is shared between installations, and the plugin contains no URLs, tokens, Discord IDs, or database IDs until the user configures it.

## Design

- Plugin: standard SimHub C# plugin (.NET Framework 4.8), RaceRoom only.
- Bot: TypeScript Cloudflare Worker + D1, hosted by whoever runs the bot. No PC needs to stay on.
- PB key: **Discord user + RaceRoom track/layout + car**. No sim field.
- Uploads: one small `POST /api/laps` per valid completed lap **per linked server**; no batching.
- Race results: each connected member's plugin sends one `POST /api/races` for its own result in RaceRoom **community** (`GameMode=5`) and **ranked** (`GameMode=6`) Race sessions. The bot correlates uploads by game mode, track/layout, lap count, and start time (within ten minutes), then posts one race embed and edits it as more members finish. Only linked members who uploaded appear in it.
- Race output: start position, finish position, finish status, best race lap, and total race time. Total time is the sum of the plugin's observed laps, shown only for finished drivers whose every lap was observed; lap-based races additionally require the full advertised distance. Otherwise it is omitted.
- Race channels: race results use `/racechannels` when configured and otherwise fall back to the PB announcement channels. Plugin updates use `/releasechannels` and fall back to the PB announcement channels. There is no race lookup command; race reports are embeds only.
- Consent: users run `/connect`, review the consent text, and paste a one-time link token into the plugin.
- Multi-server: one plugin install can hold several named tokens. Add, rename, or remove them at any time.
- Announcements: rich embeds only; no screenshots, files, or replay uploads. Admins can allow the bot to edit a user's previous PB message instead of posting a new one.
- Session filter: only RaceRoom **Leaderboard Challenge** laps produce PB uploads; test drive, track day and AI sessions are ignored.

```text
RaceRoom -> SimHub plugin (one Bot Base URL, N named tokens)
          -> HTTPS POST /api/laps once per token with Bearer link token
          -> HTTPS POST /api/races once per token when a community/ranked race ends
          -> Worker verifies consent, stores data in D1 (isolated by guild_id)
          -> Worker updates PBs and consolidates race results
          -> Worker posts or edits embeds in configured Discord channel(s)
```

All tokens must be from the same Worker URL. Discord data stays isolated per server, so the same
lap can update separate PBs in each linked server.

## For players

1. Ask the Discord server admin to deploy the bot and add announcement channels with `/channels add`. Race results use `/racechannels add` and plugin updates use `/releasechannels add` when they should go somewhere else.
2. Download `RaceRoomTracker.Plugin.dll` from this repository's **Releases** (or `dist/` if using a source checkout). The `.pdb` is optional; install it only if you want to help diagnose a crash.
3. Close SimHub, delete any old `SimHubLapTimer.Plugin.dll`, copy the new DLL into the SimHub install directory, and start SimHub. Existing settings and `LapTimer*` dashboard bindings are kept.
4. Open the **RaceRoom Tracker** settings page and set:
   - **Bot Base URL**: the Worker URL provided by the server admin
   - **Linked Discord servers**: click **Add server** for each `/connect` token, and give each one a name you recognise
   - **Enabled**: on
   - **Report my result from community and ranked races**: on (optional)
5. Click **Test all servers**, then drive a valid RaceRoom **Leaderboard Challenge** lap or finish a community/ranked race. Each configured server receives the upload. Other RaceRoom game modes are ignored.

See [docs/install-plugin.md](docs/install-plugin.md) for details.

## For server admins

Deploy your own Worker and D1 database, create a Discord application/bot, register slash commands, and set the interactions URL. See:

- [Bot admin guide](docs/bot-admin-guide.md)
- [Bot source README](bot/README.md)
- [Privacy and consent](docs/privacy-and-consent.md)
- [Publishing a release](docs/publishing.md)

The tracked Worker configuration in `bot/wrangler.toml` contains placeholders. Copy it to the gitignored `bot/wrangler.local.toml` and put your own values there before deploying. Never commit your bot token or a real public key/D1 ID. See the [Bot source README](bot/README.md).

## Repository layout

```text
plugin/   C# SimHub plugin source
bot/      Cloudflare Worker source, schema, and deploy scripts
tests/    Worker/PB logic tests
docs/     Player, admin, and privacy guides
dist/     Published plugin DLL for Releases
```

## Development checks

Build `tests/plugin/RaceRoomTracker.Plugin.Tests.csproj` and run the resulting `.exe` to check token migration, multi-server upload behavior, leaderboard-only mode filtering, and race-result tracking. See [multi-server testing](docs/multiserver-testing.md).

```powershell
cd bot
npm install
npm run typecheck
npm test
```

## License

Public domain — see [LICENSE](LICENSE). Use, modify, and share it however you like.
