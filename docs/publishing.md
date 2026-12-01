# Publishing a release

This repository contains source and a `dist/` folder for the compiled SimHub plugin. Keep secrets and personal server details out of both.

## Before tagging

1. Build the plugin in Visual Studio with **Release** selected.
2. Copy `plugin/bin/Release/RaceRoomTracker.Plugin.dll` into `dist/`.
3. Optionally copy the `.pdb` too.
4. Confirm the DLL contains no personal values:

   ```powershell
   $bytes = [IO.File]::ReadAllBytes('dist\RaceRoomTracker.Plugin.dll')
   $text = [Text.Encoding]::ASCII.GetString($bytes)
   @('workers.dev', 'discord.com', 'Bearer ') | ForEach-Object { "$_ = $($text.Contains($_))" }
   ```

   Placeholder strings such as `https://<your-worker>.workers.dev` are expected. Real URLs, tokens, guild IDs, and database IDs are not.

5. Run the plugin checks (build and execute `tests/plugin/RaceRoomTracker.Plugin.Tests.exe`). This verifies settings/token migration, one upload producing one POST per token, leaderboard-only PB filtering, and race-result tracking. See [multi-server testing](multiserver-testing.md).
6. Run the Worker checks:

   ```powershell
   cd bot
   npm run typecheck
   npm test
   ```

## GitHub

1. Commit the source, docs, and `dist/*.dll`.
2. Tag the commit, for example `v1.0.0`.
3. Create a GitHub Release for that tag.
4. Attach `dist/RaceRoomTracker.Plugin.dll` to the release.

Players download that DLL, enter their own Worker URL, and add one or more named link tokens in SimHub.
