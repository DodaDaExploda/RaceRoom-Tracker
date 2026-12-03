using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace RaceRoomTracker.Plugin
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

        /// <summary>
        /// Builds the race-tracking view from the same shared-memory structure. The race
        /// tracker needs the field (for a correlation fingerprint) and the local driver's
        /// finish/lap state, which the lap snapshot above does not carry.
        /// </summary>
        public static RaceSessionSample TryReadRaceSession(object rawData)
        {
            if (rawData == null)
                return null;

            R3E.Data.Shared? maybeShared = rawData as R3E.Data.Shared?;
            if (!maybeShared.HasValue)
                return null;

            R3E.Data.Shared shared = maybeShared.Value;

            string trackName = DecodeFixedString(shared.TrackName);
            string layoutName = DecodeFixedString(shared.LayoutName);

            var sample = new RaceSessionSample
            {
                GameMode = shared.GameMode,
                SessionType = shared.SessionType,
                SessionPhase = shared.SessionPhase,
                SessionIteration = shared.SessionIteration,
                TrackId = shared.TrackId,
                LayoutId = shared.LayoutId,
                TrackName = trackName,
                LayoutName = layoutName,
                NumberOfLaps = shared.NumberOfLaps > 0
                    ? shared.NumberOfLaps
                    : shared.RaceSessionLaps.Race1,
                LocalPosition = shared.Position,
                LocalFinishStatus = shared.FinishStatus,
                LocalCompletedLaps = shared.CompletedLaps,
                // -1 = unavailable, 0 = off, 1-5 = red lights, 6 = green.
                LocalStartLights = shared.StartLights,
                LocalCarSpeed = shared.CarSpeed,
                // Root-level RaceRoom fields: -1 = unavailable. Incident points are
                // only exposed for the local car, never for rivals.
                LocalIncidentPoints = shared.IncidentPoints,
                LocalMaxIncidentPoints = shared.MaxIncidentPoints,
                PreviousLapTimeMs = ToMilliseconds(shared.LapTimePreviousSelf),
                LocalBestLapMs = ToMilliseconds(shared.LapTimeBestSelf)
            };

            int localUserId = shared.VehicleInfo.UserId != 0
                ? shared.VehicleInfo.UserId
                : shared.Player.UserId;
            int localSlotId = shared.VehicleInfo.SlotId;

            R3E.Data.DriverData[] allDrivers = shared.DriverData;
            int count = shared.NumCars;
            if (allDrivers == null)
                count = 0;
            if (count > allDrivers.Length)
                count = allDrivers.Length;

            for (int i = 0; i < count; i++)
            {
                R3E.Data.DriverData raw = allDrivers[i];
                var driver = new RaceDriverSample
                {
                    UserId = raw.DriverInfo.UserId,
                    SlotId = raw.DriverInfo.SlotId,
                    Name = DecodeFixedString(raw.DriverInfo.Name),
                    CarNumber = raw.DriverInfo.CarNumber,
                    CarId = raw.DriverInfo.ModelId,
                    CarClassId = raw.DriverInfo.ClassId,
                    Place = raw.Place,
                    FinishStatus = raw.FinishStatus,
                    CompletedLaps = raw.CompletedLaps,
                    BestLapMs = ToMilliseconds(raw.SectorTimeBestSelf.Sector3),
                    // 0 waiting, 1 corridor, 2 green, -1 unavailable.
                    StartPhase = raw.StartPhase
                };

                sample.Drivers.Add(driver);

                bool isLocal = (localUserId != 0 && driver.UserId == localUserId)
                               || (localSlotId != 0 && driver.SlotId == localSlotId);
                if (isLocal)
                    sample.LocalDriver = driver;
            }

            return sample;
        }

        private static int ToMilliseconds(float seconds)
        {
            if (float.IsNaN(seconds) || float.IsInfinity(seconds) || seconds <= 0)
                return 0;

            double milliseconds = seconds * 1000.0;
            if (milliseconds > int.MaxValue)
                return 0;

            return (int)Math.Round(milliseconds, MidpointRounding.AwayFromZero);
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
