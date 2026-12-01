# Verifying multi-server uploads

Use this checklist when changing the plugin's link-token handling.

## Setup

1. Build the plugin in **Release** and copy the DLL into SimHub.
2. Start SimHub and open **RaceRoom Tracker** settings.
3. Set **Bot Base URL** to the Worker URL used by the Discord servers.
4. Remove any stale server rows, then click **Add server** twice.
5. Name them `Test A` and `Test B`. Paste a valid `/connect` token into `Test A` and a deliberately invalid token into `Test B`.

## Expected results

- **Test all servers** reports `OK` for `Test A` and `FAIL (HTTP 401)` for `Test B`.
- The status line shows `Servers: 2`.
- A valid RaceRoom lap increments `sent` on `Test A` and `failed` on `Test B`.
- Overall status becomes `Partial`, not `OK`.
- Replacing the `Test B` token with a second valid token and driving another lap increments both rows and sets the status to `OK`.
- Renaming `Test A` keeps its per-server counters.
- Clicking **Remove** on `Test B` reduces `Servers` to 1; further laps are uploaded only to `Test A`.

## Migration

An install whose settings file still contains the old single `LinkToken` field should gain one server named `Discord server` on first start, with the same token, and uploads should continue without user action.

## No file uploads

The plugin only sends `POST /api/laps` JSON. It never sends screenshots, files, or replay data.
