using System;
using System.Globalization;
using System.Text;

namespace SimHubLapTimer.Plugin
{
    /// <summary>
    /// Thin, read-only view over R3E.Data.Shared from RREReader.dll.
    /// DataUpdate must never throw, so every conversion here is defensive.
    /// </summary>
    public sealed class RaceRoomSnapshot
    {
        public int TrackId { get; set; }
        public int LayoutId { get; set; }
        public int CarId { get; set; }
        public int CarClassId { get; set; }
        public int? RaceRoomUserId { get; set; }
        public string PlayerName { get; set; }
        public string DriverName { get; set; }
        public string TrackName { get; set; }
        public string LayoutName { get; set; }
        public string SessionName { get; set; }
        public int GameMode { get; set; }
        public int CompletedLaps { get; set; }
        public int PrevLapValid { get; set; }
        public float LapTimePreviousSelf { get; set; }
    }

    public static class RaceRoomDataReader
    {
        /// <summary>
        /// Attempts to cast the raw game data object to the RaceRoom shared-memory structure.
        /// Returns null when the cast fails or when the user disabled raw data; the caller then
        /// falls back to SimHub's normalized fields.
        /// </summary>
        public static RaceRoomSnapshot TryRead(object rawData, bool preferSharedMemory)
        {
            if (!preferSharedMemory || rawData == null)
                return null;

            // R3E.Data.Shared is a value type, so 'as' needs the nullable form for a boxed instance.
            R3E.Data.Shared? maybeShared = rawData as R3E.Data.Shared?;
            if (!maybeShared.HasValue)
                return null;

            R3E.Data.Shared shared = maybeShared.Value;

            int userId = shared.VehicleInfo.UserId;
            if (userId == 0)
                userId = shared.Player.UserId;

            return new RaceRoomSnapshot
            {
                TrackId = shared.TrackId,
                LayoutId = shared.LayoutId,
                CarId = shared.VehicleInfo.ModelId,
                CarClassId = shared.VehicleInfo.ClassId,
                RaceRoomUserId = userId != 0 ? (int?)userId : null,
                PlayerName = DecodeFixedString(shared.PlayerName),
                DriverName = DecodeFixedString(shared.VehicleInfo.Name),
                TrackName = DecodeFixedString(shared.TrackName),
                LayoutName = DecodeFixedString(shared.LayoutName),
                SessionName = GetSessionName(shared.SessionType),
                GameMode = shared.GameMode,
                CompletedLaps = shared.CompletedLaps,
                PrevLapValid = shared.PrevLapValid,
                LapTimePreviousSelf = shared.LapTimePreviousSelf
            };
        }

        /// <summary>RaceRoom writes fixed-size UTF-8 byte arrays padded with zeros.</summary>
        private static string DecodeFixedString(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0)
                return string.Empty;

            int length = Array.IndexOf(bytes, (byte)0);
            if (length < 0)
                length = bytes.Length;

            return Encoding.UTF8.GetString(bytes, 0, length).Trim();
        }

        /// <summary>Maps R3E.Constant+Session values to the strings used by the worker.</summary>
        private static string GetSessionName(int sessionType)
        {
            switch (sessionType)
            {
                case 0: return "Practice";
                case 1: return "Qualify";
                case 2: return "Race";
                case 3: return "Warmup";
                case -1: return "Unknown";
                default: return "Session " + sessionType.ToString(CultureInfo.InvariantCulture);
            }
        }
    }
}
