# SimHub Lap Timer plugin (RaceRoom only)

Build with Visual Studio 2022 as a .NET Framework 4.8 class library. The project reads
SimHub DLL paths from `SIMHUB_INSTALL_PATH` (set by the SimHub SDK demo workflow) and
copies `SimHubLapTimer.Plugin.dll` / `.pdb` into the SimHub install folder after build.

## Setup

1. Open `SimHubLapTimer.Plugin.csproj` in Visual Studio and build.
2. Start SimHub with RaceRoom; the plugin appears as **SimHub Lap Timer**.
3. In plugin settings, set:
   - **Bot base URL** — Cloudflare Worker origin (no trailing `/api/laps`).
   - **Linked Discord servers** — one named bearer token per server, issued by the bot's `/connect`.
   - Optionally a **Driver override** and queue/timeout values.
4. Use **Test all servers** to check `GET {base}/health` for each token, or trigger the SimHub action
   `TestConnection`.

## Behaviour

- Only RaceRoom sessions are considered (`RaceRoom`, `R3E`, `RREReader`, or `RRRE`
  in the SimHub game identity). Replay, spectator, paused and menu frames are ignored.
- Completed laps come from `GameData.NewData.SessionLapHistory`. Only entries with
  `IsValid == true` are uploaded, deduplicated by `LapId` (with a deterministic MD5
  fallback when SimHub supplies `Guid.Empty`).
- Only `R3E.Data.Shared` game mode `LeaderboardChallenge` (1) is accepted. Race,
  test drive, track day, AI, and multiplayer sessions are ignored before upload.
- Raw `R3E.Data.Shared` values are required for game mode, IDs, names and session type.
- `DataUpdate` only enqueues. HTTP POSTs, retries and status updates run on a
  background task. Retries: initial attempt + 3 retries after 250/500/1000 ms.
- No Discord token and no file uploads live in the plugin.

## JSON posted to `POST /api/laps`

```json
{
  "lapId": "guid string",
  "trackId": 41,
  "layoutId": 2,
  "trackName": "Spa-Francorchamps",
  "carId": 312,
  "carClassId": 5,
  "carName": "Porsche 911 GT3 R (992)",
  "raceRoomUserId": 123456,
  "playerName": "DriverName",
  "lapTimeMs": 91234,
  "isValid": true,
  "sessionType": "Qualify",
  "gameMode": "LeaderboardChallenge",
  "recordedAt": "2026-11-29T12:34:56.000Z"
}
```

Unknown numeric IDs are `0`; an unknown RaceRoom user ID is serialized as `0`.
`recordedAt` is always UTC with millisecond precision and a trailing `Z`.
