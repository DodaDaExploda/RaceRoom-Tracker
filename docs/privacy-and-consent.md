# Privacy and consent

Users must explicitly opt in before any lap or race data is uploaded. This happens with `/connect` in Discord.

## Consent text (v1)

> I agree that my RaceRoom lap times, race results, and related details (Discord user ID and display name, RaceRoom user ID and player name, track/layout, car/class, session type, game mode, lap times, race start/finish times, grid and finish positions, finish status, completed laps, total race time, and timestamps) may be stored by this bot and posted in the Discord server where I run `/connect`. The bot may keep the Discord message ID of my PB or race announcement so it can edit that message instead of posting a new one. I can revoke this later with `/disconnect` or delete my stored data with `/forgetme`.

The bot records the consent version and acceptance time. Every upload checks that consent is still active.

## Data stored

For each linked user in each Discord server:

- Discord user ID and display name
- RaceRoom user ID and player name (when available)
- One-time link token hash (never the raw token)
- Consent timestamp and version
- Last upload timestamp

For each valid lap:

- Lap ID
- Track ID, layout ID, and display names
- Car ID, class ID, and display names
- Lap time in milliseconds
- Session type and RaceRoom game mode
- Recorded timestamp

For each race result:

- Game mode, track ID/layout ID and names, lap count, race start/finish timestamps
- Start and finish field fingerprints (hashes of sorted human RaceRoom user IDs) used only to correlate uploads and distinguish same-race field changes from separate splits
- The member's own RaceRoom user ID, player name, car number, car/class IDs
- Grid position, finish position, finish status, completed laps
- The member's own incident points and the server incident limit, when RaceRoom reports them
- Best race lap and total race time, when the plugin can calculate them

Personal bests are stored per Discord user, track/layout, and car. Tracks and cars are stored once in small lookup tables. The bot also stores Discord announcement and race message IDs per channel so it can edit the same post instead of posting duplicates.

## Revoking and deleting

- `/disconnect` revokes future uploads immediately but keeps existing lap history, PBs, and race results.
- `/forgetme` revokes future uploads and deletes that user's laps, PBs, race results, consent events, and link hash for that guild. Race posts with other participants are edited to remove the deleted user; race posts with no participants left are removed.

Discord messages already delivered to a channel may remain in the server's history. Use `/forgetme` to trigger the bot's cleanup, and contact the server admin if an old message still contains your data.

## Plugin token storage

The plugin stores each link token locally in SimHub plugin settings, together with the name you gave that server. Treat every token like a password. If one is exposed:

1. Run `/disconnect` in Discord for that server.
2. Run `/connect` again to create a new token.
3. Replace the token in the matching plugin row (or remove the row).

Removing a server from the plugin only stops future uploads from this PC. It does not delete Discord data; use `/forgetme` in that server for deletion.

The plugin's settings file imports the old `RaceRoomLapPlugin.GeneralSettings.json` once after the rename. The old file is left in place; delete it manually if you want to remove a stale copy of your tokens.

The Discord bot token is never stored in the plugin.
