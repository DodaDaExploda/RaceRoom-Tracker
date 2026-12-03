# Publishing a release

This repository contains source and a `dist/` folder for the compiled SimHub plugin. Keep secrets and personal server details out of both.

## Before tagging

1. Confirm the version in `plugin/Properties/AssemblyInfo.cs` matches `bot/release-notes.json`, and update the summary/change list in that JSON for the release.
2. Build the plugin in Visual Studio with **Release** selected.
3. Copy `plugin/bin/Release/RaceRoomTracker.Plugin.dll` into `dist/`.
4. Optionally copy the `.pdb` too.
5. Confirm the DLL contains no personal values:

   ```powershell
   $bytes = [IO.File]::ReadAllBytes('dist\RaceRoomTracker.Plugin.dll')
   $text = [Text.Encoding]::ASCII.GetString($bytes)
   @('workers.dev', 'discord.com', 'Bearer ') | ForEach-Object { "$_ = $($text.Contains($_))" }
   ```

   Placeholder strings such as `https://<your-worker>.workers.dev` are expected. Real URLs, tokens, guild IDs, and database IDs are not.

6. Run the plugin checks (build and execute `tests/plugin/RaceRoomTracker.Plugin.Tests.exe`). This verifies settings/token migration, one upload producing one POST per token, leaderboard-only PB filtering, and race-result tracking. See [multi-server testing](multiserver-testing.md).
7. Run the Worker checks:

   ```powershell
   cd bot
   npm run typecheck
   npm test
   ```

## GitHub

1. Commit the source, docs, and `dist/*.dll`.
2. Tag the commit, for example `v1.1.2`.
3. Create a GitHub Release for that tag.
4. Attach `dist/RaceRoomTracker.Plugin.dll` to the release.

Players download that DLL, enter their own Worker URL, and add one or more named link tokens in SimHub.

## Deploy the bot and announce the release

After the plugin release exists, apply any new D1 migrations and deploy the Worker:

```powershell
cd bot
npm run db:migrate:incidents:remote
npm run db:migrate:releases:remote
npm run db:migrate:release-channels:remote
npm run deploy
```

`npm run deploy` announces the version from `release-notes.json` once per version, in the plugin update channels (or announcement channels when no plugin update channel is configured). It needs `DISCORD_BOT_TOKEN` in the environment or in the untracked `bot/.dev.vars`. If the announcement is skipped, fix the token/channel configuration and call `POST /admin/plugin-release` manually with the bot token; the deploy can be rerun, but the release is only marked as announced after at least one post succeeds.
