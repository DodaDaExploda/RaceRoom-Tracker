namespace SimHubLapTimer.Plugin
{
    /// <summary>
    /// Settings persisted by SimHub via ReadCommonSettings / SaveCommonSettings.
    /// Fields (rather than properties) are used to match the SDK demo and JSON.net serialization.
    /// </summary>
    public class PluginSettings
    {
        /// <summary>Base URL of the Cloudflare Worker, e.g. https://my-worker.workers.dev.</summary>
        public string BotBaseUrl = "https://<your-worker>.workers.dev";

        /// <summary>Bearer token used by the worker to link this install to a Discord user.</summary>
        public string LinkToken = "";

        /// <summary>Master switch for lap capture.</summary>
        public bool Enabled = true;

        /// <summary>Prefer R3E.Data.Shared from RREReader.dll over SimHub normalized fields.</summary>
        public bool PreferRaceRoomSharedMemory = true;

        /// <summary>Optional display name override; useful when RaceRoom exposes a placeholder name.</summary>
        public string DriverOverride = "";

        /// <summary>Maximum number of laps waiting for upload.</summary>
        public int MaxQueueSize = 100;

        /// <summary>Per-request HTTP timeout in seconds.</summary>
        public int TimeoutSeconds = 10;
    }
}
