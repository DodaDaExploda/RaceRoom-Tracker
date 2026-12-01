using System;
using System.Collections.Generic;
using System.Globalization;

namespace RaceRoomTracker.Plugin
{
    /// <summary>
    /// One linked Discord server. The name is chosen by the user so they can recognise
    /// the server; the id stays stable across renames so upload statistics survive edits.
    /// </summary>
    public class TokenProfile
    {
        /// <summary>Stable identifier, used to keep per-server status across settings edits.</summary>
        public string Id = "";

        /// <summary>User-defined label, e.g. "Main server" or "Friends".</summary>
        public string Name = "";

        /// <summary>Bearer token returned by Discord /connect.</summary>
        public string Token = "";
    }

    /// <summary>
    /// Settings persisted by SimHub via ReadCommonSettings / SaveCommonSettings.
    /// Fields (rather than properties) are used to match the SDK demo and JSON.net serialization.
    /// </summary>
    public class PluginSettings
    {
        /// <summary>Base URL of the Cloudflare Worker, e.g. https://my-worker.workers.dev.</summary>
        public string BotBaseUrl = "https://<your-worker>.workers.dev";

        /// <summary>
        /// Legacy single-token field. Kept so existing installs load cleanly, then migrated
        /// into Tokens and cleared. Do not use this for new uploads.
        /// </summary>
        public string LinkToken = "";

        /// <summary>One entry per Discord server this install should upload to.</summary>
        public List<TokenProfile> Tokens = new List<TokenProfile>();

        /// <summary>Master switch for lap and race-result capture.</summary>
        public bool Enabled = true;

        /// <summary>Upload the local driver's own result from community and ranked races.</summary>
        public bool ReportRaces = true;

        /// <summary>Prefer R3E.Data.Shared from RREReader.dll over SimHub normalized fields.</summary>
        public bool PreferRaceRoomSharedMemory = true;

        /// <summary>Optional display name override; useful when RaceRoom exposes a placeholder name.</summary>
        public string DriverOverride = "";

        /// <summary>Maximum number of laps waiting for upload.</summary>
        public int MaxQueueSize = 100;

        /// <summary>Per-request HTTP timeout in seconds.</summary>
        public int TimeoutSeconds = 10;

        /// <summary>
        /// Validates values and migrates the original single LinkToken into a named profile.
        /// Safe to call repeatedly, including on every settings save.
        /// </summary>
        public void Normalize()
        {
            BotBaseUrl = (BotBaseUrl ?? "").Trim().TrimEnd('/');
            DriverOverride = DriverOverride ?? "";

            // Leaderboard-only filtering needs R3E.Data.Shared.GameMode.
            PreferRaceRoomSharedMemory = true;

            if (Tokens == null)
                Tokens = new List<TokenProfile>();

            // Existing installs had one LinkToken field. Turn it into one named server,
            // then clear it so later saves do not keep re-migrating the same token.
            string legacyToken = (LinkToken ?? "").Trim();
            if (legacyToken.Length > 0 && Tokens.Count == 0)
            {
                Tokens.Add(new TokenProfile
                {
                    Id = Guid.NewGuid().ToString("N"),
                    Name = "Discord server",
                    Token = legacyToken
                });
            }
            LinkToken = "";

            int index = 0;
            foreach (TokenProfile profile in Tokens)
            {
                if (profile == null)
                    continue;

                index++;
                if (string.IsNullOrWhiteSpace(profile.Id))
                    profile.Id = Guid.NewGuid().ToString("N");

                profile.Token = (profile.Token ?? "").Trim();
                string name = (profile.Name ?? "").Trim();
                profile.Name = name.Length > 0
                    ? name
                    : "Server " + index.ToString(CultureInfo.InvariantCulture);
            }

            if (MaxQueueSize < 1)
                MaxQueueSize = 100;
            if (TimeoutSeconds < 1)
                TimeoutSeconds = 10;
        }
    }
}
