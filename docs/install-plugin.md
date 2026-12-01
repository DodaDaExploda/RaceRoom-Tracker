# Installing the RaceRoom Tracker plugin

## Prerequisites

- Windows
- SimHub installed (the plugin targets SimHub 3 / .NET Framework 4.8)
- A deployed bot instance and at least one link token from `/connect` in Discord
- Either the prebuilt DLL from GitHub Releases, or Visual Studio 2022 / MSBuild to build it yourself

## Install the prebuilt DLL

1. Download `RaceRoomTracker.Plugin.dll` from the repository's GitHub Release (or from `dist/` in a source checkout).
2. Close SimHub.
3. Delete any old `SimHubLapTimer.Plugin.dll` from the SimHub install directory. Keeping both DLLs would make both plugins upload.
4. Copy the new DLL into the SimHub install directory, for example `C:\Program Files (x86)\SimHub`.
5. Start SimHub and continue with the settings steps below.

The compiled DLL contains no server URL, Discord ID, database ID, or token. You must enter your own Worker URL and link tokens in the settings.

## Build from source

The project uses the same SimHub SDK pattern as the official SDK demo:

- References SimHub DLLs through `$(SIMHUB_INSTALL_PATH)`.
- Copies the built DLL into the SimHub install directory after build.

If `SIMHUB_INSTALL_PATH` is not already set by SimHub, set it to the folder containing `SimHubWPF.exe`. A trailing backslash is allowed:

```powershell
setx SIMHUB_INSTALL_PATH "C:\Program Files (x86)\SimHub\"
```

Restart Visual Studio after running `setx` so the new environment variable is visible to the build. The post-build copy is best-effort: if the variable is missing or the copy fails, the build still succeeds and prints a warning. You can always copy the DLL manually.

Then:

1. Open `plugin/RaceRoomTracker.Plugin.csproj` in Visual Studio.
2. Select **Release**.
3. Build. The post-build step copies the plugin DLL into the SimHub install directory.

Or with MSBuild:

```powershell
msbuild plugin\RaceRoomTracker.Plugin.csproj /p:Configuration=Release
```

## Install

1. Close SimHub if it is running.
2. Delete any old `SimHubLapTimer.Plugin.dll`, then ensure `RaceRoomTracker.Plugin.dll` is in the SimHub install directory (for example `C:\Program Files (x86)\SimHub`).
3. Start SimHub.
4. Open the plugin settings page for **RaceRoom Tracker**.
5. Configure:

   | Setting | Value |
   | --- | --- |
   | Bot Base URL | Your Worker URL, e.g. `https://simhub-laptimer-bot.<account>.workers.dev` |
   | Linked Discord servers | One named token per server, from Discord `/connect` |
   | Enabled | On |
   | Report my result from community and ranked races | Recommended; posts your own result when a RaceRoom online race ends |
   | Use RaceRoom shared memory | Required for game-mode and race filtering |
   | Driver Override | Optional; overrides the reported driver name |

6. Click **Add server**, paste the token from `/connect`, and type a name such as `Friends server`. Repeat for every Discord server you want to upload to.
7. Click **Test all servers**. Each row should show an OK status.
8. Start RaceRoom and complete a valid **Leaderboard Challenge** lap or finish a community/ranked race. Each upload is sent once per configured server. Other game modes are ignored.

## Upgrading from SimHub LapTimer

- The plugin was renamed to **RaceRoom Tracker**. Remove the old DLL before installing the new one.
- Existing bot URLs and link tokens are imported automatically from `RaceRoomLapPlugin.GeneralSettings.json` on first start. The old settings file is left in place.
- Existing dashboards keep working because the original `LapTimerStatus`, `LapTimerTargets`, `LapTimerQueued`, `LapTimerSent`, and `LapTimerFailed` bindings are still exposed. New dashboards can use the matching `RaceRoomTracker*` names.
- The SimHub action `TestConnection` and the `LapUploadQueued` event keep working; race results also raise `RaceUploadQueued`.

## Multiple Discord servers

One plugin install can serve several Discord servers from the same Worker:

- Click **Add server** to create a new named token entry.
- Rename a server by editing its name field. Per-server counters survive renames.
- Click **Remove** to stop uploading to that server. Existing laps and PBs in Discord are not deleted; revoke them in Discord with `/disconnect` or `/forgetme`.
- A server with an empty token is ignored until a token is pasted in.
- All tokens must belong to the same Bot Base URL. If you run separate Workers for separate communities, use separate plugin installs.
- Each valid lap is sent once per active token. A failed server does not block the others.

Settings are stored locally in SimHub's plugin settings file. Existing installs with the old single **Link Token** field are migrated automatically into one named server on first start.

## What gets uploaded

For each valid completed lap the plugin sends a small JSON event:

- lap ID (for deduplication)
- track ID/layout ID and names
- car ID/class ID and names
- RaceRoom user ID and player name (when available)
- lap time in milliseconds
- session type and RaceRoom game mode
- recorded timestamp

For each community or ranked Race session the plugin sends one result for its own
driver: race start/finish time, track/layout, lap count, field size, and the driver's
start position, finish position, finish status, completed laps, best lap, and total
race time (when it can be calculated).

Invalid laps, replays, spectator laps, non-leaderboard PB laps, and non-race sessions are ignored.

## Security note

Each link token grants this plugin permission to upload laps and race results for one Discord user in one server. Treat every token like a password. If one leaks, run `/disconnect` in that server and generate a new one with `/connect`, then replace it in the plugin.

## Troubleshooting

- **No laps appear**: confirm the game name is recognized as RaceRoom, the plugin is enabled, and at least one token is present and valid with `/status` in Discord.
- **One server works but another does not**: check that server's row in **Test all servers**; a rejected token shows `FAIL (HTTP 401)`. Generate a new token with `/connect` in that server and replace it.
- **Test connection fails**: check the Bot Base URL has no trailing path and that the Worker is deployed.
- **Wrong driver name**: set `Driver Override`. Keep RaceRoom shared memory enabled; game-mode and race filtering need it.
- **Duplicate announcements should not happen**: laps are deduplicated by RaceRoom/SimHub lap ID.
