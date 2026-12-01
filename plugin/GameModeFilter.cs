using System.Globalization;

namespace RaceRoomTracker.Plugin
{
    /// <summary>
    /// RaceRoom game-mode values that matter for upload filtering.
    /// Kept separate from R3E.Data.Shared so the rule can be unit tested without SimHub DLLs.
    /// </summary>
    public static class GameModeFilter
    {
        public const int LeaderboardChallenge = 1;
        public const int Multiplayer = 5;
        public const int MultiplayerRanked = 6;

        /// <summary>Only leaderboard challenge sessions may produce PB uploads.</summary>
        public static bool IsAllowed(int gameMode)
        {
            return gameMode == LeaderboardChallenge;
        }

        /// <summary>Community and ranked multiplayer races may produce race-result uploads.</summary>
        public static bool IsRaceMode(int gameMode)
        {
            return gameMode == Multiplayer || gameMode == MultiplayerRanked;
        }

        /// <summary>Human-readable mode for payloads and throttled skip diagnostics.</summary>
        public static string Name(int gameMode)
        {
            switch (gameMode)
            {
                case 0: return "TrackTest";
                case 1: return "LeaderboardChallenge";
                case 2: return "Competition";
                case 3: return "SingleRace";
                case 4: return "Championship";
                case 5: return "Multiplayer";
                case 6: return "MultiplayerRanked";
                case 7: return "TryBeforeYouBuy";
                case -1: return "Unavailable";
                default: return "Mode " + gameMode.ToString(CultureInfo.InvariantCulture);
            }
        }
    }
}
