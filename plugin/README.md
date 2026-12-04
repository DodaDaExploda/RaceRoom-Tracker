# RaceRoom Tracker plugin (RaceRoom only)

Build with Visual Studio 2022 as a .NET Framework 4.8 class library. The project reads
SimHub DLL paths from `SIMHUB_INSTALL_PATH` (set by the SimHub SDK demo workflow) and
copies `RaceRoomTracker.Plugin.dll` / `.pdb` into the SimHub install folder after build.

## Setup

1. Open `RaceRoomTracker.Plugin.csproj` in Visual Studio and build.
2. Start SimHub with RaceRoom; the plugin appears as **RaceRoom Tracker**.
3. In plugin settings, set:
   - **Bot base URL** — Cloudflare Worker origin (no trailing `/api/laps`).
   - **Linked Discord servers** — one named bearer token per server, issued by the bot's `/connect`.
   - **Report my result from community and ranked races** — on by default.
   - Optionally a **Driver override** and queue/timeout values.
4. Use **Test all servers** to check `GET {base}/health` for each token, or trigger the SimHub action
   `TestConnection`.

Existing installs: remove the old `SimHubLapTimer.Plugin.dll` before installing this
one. Settings are imported once from `RaceRoomLapPlugin.GeneralSettings.json`; the
legacy `LapTimer*` dashboard delegates and `LapUploadQueued` event still work.

## Behaviour

- Only RaceRoom sessions are considered (`RaceRoom`, `R3E`, `RREReader`, or `RRRE`
  in the SimHub game identity). Replay, spectator, paused and menu frames are ignored.
- Completed laps come from `GameData.NewData.SessionLapHistory`. Only entries with
  `IsValid == true` are uploaded, deduplicated by `LapId` (with a deterministic MD5
  fallback when SimHub supplies `Guid.Empty`).
- Only `R3E.Data.Shared` game mode `LeaderboardChallenge` (1) produces PB uploads.
  Test drive, track day and AI sessions are ignored before upload.
- Community (`GameMode=5`) and ranked (`GameMode=6`) **Race** sessions produce one
  race result for the local driver, after the driver finishes or shortly after the
  checkered flag. Each connected member's plugin uploads only its own result; the bot
  merges them into one post.
- Total race time is uploaded only for a finished driver whose every lap was observed.
  Lap-based races additionally require the full advertised distance; time-based races use
  the driver's own completed laps. Otherwise the bot omits it.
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

## JSON posted to `POST /api/races`

```json
{
  "gameMode": "MultiplayerRanked",
  "trackId": 41,
  "layoutId": 2,
  "trackName": "Spa-Francorchamps",
  "layoutName": "Endurance",
  "sessionLaps": 12,
  "startedAt": "2026-11-30T18:00:00.000Z",
  "finishedAt": "2026-11-30T18:24:12.000Z",
  "fieldFingerprint": "sha-256 hex of sorted human RaceRoom user IDs at finish/end observation",
  "startFieldFingerprint": "sha-256 hex of sorted human RaceRoom user IDs at green start, or null",
  "participantCount": 18,
  "driver": {
    "raceRoomUserId": 123456,
    "playerName": "DriverName",
    "carNumber": 7,
    "carId": 312,
    "carClassId": 5,
    "startPosition": 4,
    "finishPosition": 2,
    "finishStatus": "Finished",
    "completedLaps": 12,
    "bestLapMs": 91234,
    "totalTimeMs": 1128234
  }
}
```

`fieldFingerprint` (finish/end observation) and `startFieldFingerprint` (clean green start, or `null` when unknown) are stored only by the bot and used to correlate simultaneous uploads. They are not shown in Discord. `totalTimeMs` is `null` when the plugin could not observe every lap of a completed race.
