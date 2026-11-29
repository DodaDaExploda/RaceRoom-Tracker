# Installing the SimHub plugin

## Prerequisites

- Windows
- SimHub installed (the plugin targets SimHub 3 / .NET Framework 4.8)
- A deployed bot instance and a link token from `/connect` in Discord
- Either the prebuilt DLL from GitHub Releases, or Visual Studio 2022 / MSBuild to build it yourself

## Install the prebuilt DLL

1. Download `SimHubLapTimer.Plugin.dll` from the repository's GitHub Release (or from `dist/` in a source checkout).
2. Close SimHub.
3. Copy the DLL into the SimHub install directory, for example `C:\Program Files (x86)\SimHub`.
4. Start SimHub and continue with the settings steps below.

The compiled DLL contains no server URL, Discord ID, database ID, or token. You must enter your own Worker URL and link token in the settings.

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

1. Open `plugin/SimHubLapTimer.Plugin.csproj` in Visual Studio.
2. Select **Release**.
3. Build. The post-build step copies the plugin DLL into the SimHub install directory.

Or with MSBuild:

```powershell
msbuild plugin\SimHubLapTimer.Plugin.csproj /p:Configuration=Release
```

## Install

1. Close SimHub if it is running.
2. Ensure `SimHubLapTimer.Plugin.dll` is in the SimHub install directory (for example `C:\Program Files (x86)\SimHub`).
3. Start SimHub.
4. Open the plugin settings page for **SimHub Lap Timer**.
5. Configure:

   | Setting | Value |
   | --- | --- |
   | Bot Base URL | Your Worker URL, e.g. `https://simhub-laptimer-bot.<account>.workers.dev` |
   | Link Token | The one-time token from Discord `/connect` |
   | Enabled | On |
   | Prefer RaceRoom Shared Memory | On unless you have compatibility issues |
   | Driver Override | Optional; overrides the reported driver name |

6. Click **Test Connection**. You should see an OK status.
7. Start RaceRoom and complete a valid lap.

## What gets uploaded

For each valid completed lap the plugin sends a small JSON event:

- lap ID (for deduplication)
- track ID/layout ID and name
- car ID/class ID and name
- RaceRoom user ID and player name (when available)
- lap time in milliseconds
- session type
- recorded timestamp

Invalid laps, replays, and spectator laps are ignored.

## Security note

The link token grants this plugin permission to upload laps for one Discord user in one server. Treat it like a password. If it leaks, run `/disconnect` in Discord and generate a new one with `/connect`.

## Troubleshooting

- **No laps appear**: confirm the game name is recognized as RaceRoom, the plugin is enabled, and the token is valid with `/status` in Discord.
- **Test connection fails**: check the Bot Base URL has no trailing path and that the Worker is deployed.
- **Wrong driver name**: set `Driver Override`, or disable `Prefer RaceRoom Shared Memory` to use SimHub's normalized `PlayerName`.
- **Duplicate announcements should not happen**: laps are deduplicated by RaceRoom/SimHub lap ID.
