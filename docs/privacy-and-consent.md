# Privacy and consent

Users must explicitly opt in before any lap data is uploaded. This happens with `/connect` in Discord.

## Consent text (v1)

> I agree that my RaceRoom lap times and related details (Discord user ID and display name, RaceRoom user ID and player name, track/layout, car/class, session type, game mode, lap times, and timestamps) may be stored by this bot and posted in the Discord server where I run `/connect`. The bot may keep the Discord message ID of my PB announcement so it can edit that message instead of posting a new one. I can revoke this later with `/disconnect` or delete my stored data with `/forgetme`.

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

Personal bests are stored per Discord user, track/layout, and car. Tracks and cars are stored once in small lookup tables. The bot also stores Discord announcement message IDs per channel, user, and combo so admins can enable message editing.

## Revoking and deleting

- `/disconnect` revokes future uploads immediately but keeps existing lap history and PBs.
- `/forgetme` revokes future uploads and deletes that user's laps, PBs, consent events, and link hash for that guild.

## Plugin token storage

The plugin stores each link token locally in SimHub plugin settings, together with the name you gave that server. Treat every token like a password. If one is exposed:

1. Run `/disconnect` in Discord for that server.
2. Run `/connect` again to create a new token.
3. Replace the token in the matching plugin row (or remove the row).

Removing a server from the plugin only stops future uploads from this PC. It does not delete Discord data; use `/forgetme` in that server for deletion.

The Discord bot token is never stored in the plugin.
