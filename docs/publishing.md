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
npm run db:migrate:race-fingerprints:remote
npm run deploy
```

`npm run deploy` does not post plugin release announcements automatically. After a successful deploy, an admin can post the bundled version from `release-notes.json` at will with `/post-release` in Discord, or with the bot-token-protected `POST /admin/plugin-release` endpoint. Announcements go to plugin update channels when configured, otherwise announcement channels. Admins may re-post the same version if needed (for example after changing release channels).
