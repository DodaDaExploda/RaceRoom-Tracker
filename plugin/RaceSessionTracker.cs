using System;
using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace RaceRoomTracker.Plugin
{
    /// <summary>One car in the RaceRoom field. Only human drivers have a positive UserId.</summary>
    public sealed class RaceDriverSample
    {
        public int UserId;
        public int SlotId;
        public string Name;
        public int CarNumber;
        public int CarId;
        public int CarClassId;
        public int Place;
        public int FinishStatus;
        public int CompletedLaps;
        public int BestLapMs;
        /// <summary>StartPhase: 0 waiting, 1 corridor, 2 green, -1 unavailable.</summary>
        public int StartPhase;
    }

    /// <summary>
    /// Testable view of one RaceRoom race frame. Built by RaceRoomDataReader from R3E.Data.Shared
    /// so the state machine has no dependency on SimHub or RREReader assemblies.
    /// </summary>
    public sealed class RaceSessionSample
    {
        public int GameMode;
        public int SessionType;
        public int SessionPhase;
        public int SessionIteration;
        public int TrackId;
        public int LayoutId;
        public string TrackName;
        public string LayoutName;
        public int NumberOfLaps;
        public int LocalPosition;
        public int LocalFinishStatus;
        public int LocalCompletedLaps;
        public int LocalStartLights;
        /// <summary>Local car speed in metres per second; 0 when unavailable.</summary>
        public float LocalCarSpeed;
        public int LocalIncidentPoints;
        public int LocalMaxIncidentPoints;
        public int PreviousLapTimeMs;
        public int LocalBestLapMs;
        public RaceDriverSample LocalDriver;
        public List<RaceDriverSample> Drivers = new List<RaceDriverSample>();
    }

    /// <summary>
    /// Watches one local driver's RaceRoom online race and emits a single result payload.
    ///
    /// Start position is captured on the first green sample; lap times are accumulated when
    /// CompletedLaps advances; finish position/status are captured when the local driver's
    /// FinishStatus changes. The payload is emitted once, either when the local driver
    /// finishes or shortly after the session enters the checkered phase.
    ///
    /// Total race time is reported when the driver finished and every lap was observed. For
    /// lap-based races the full advertised distance must also be covered. Time-based races
    /// use the driver's own completed laps, which includes the final lap after the leader
    /// triggers the finish. Otherwise total time stays null.
    /// </summary>
    public sealed class RaceSessionTracker
    {
        public const int SessionRace = 2;
        public const int PhaseGarage = 1;
        public const int PhaseGridwalk = 2;
        public const int PhaseFormation = 3;
        public const int PhaseCountdown = 4;
        public const int PhaseGreen = 5;
        public const int PhaseCheckered = 6;
        public const int StartPhaseGreen = 2;
        public const int StartLightsGreen = 6;
        public const int ModeMultiplayer = 5;
        public const int ModeMultiplayerRanked = 6;

        // RaceRoom keeps the race open for a post-leader finish timer (two minutes by
        // default) so lapped or delayed drivers can complete their final lap. Keep observing
        // for that window, plus a small margin, so those drivers still get a finish status
        // and total time. If the session leaves the checkered phase earlier, the payload is
        // emitted then instead.
        private static readonly TimeSpan CheckeredGrace = TimeSpan.FromMinutes(2) + TimeSpan.FromSeconds(5);

        private readonly List<int> _lapTimes = new List<int>();

        private bool _active;
        private bool _emitted;

        private int _gameMode;
        private int _sessionIteration;
        private int _trackId;
        private int _layoutId;
        private int _numberOfLaps;
        private string _trackName;
        private string _layoutName;

        private DateTime? _startedAtUtc;
        private DateTime? _finishedAtUtc;
        private DateTime? _checkeredAtUtc;
        private int? _startPosition;
        private int? _gridPosition;
        private bool _localStartComplete;
        private int? _finishPosition;
        private string _finishStatus;
        private string _startFieldFingerprint;

        private bool _allLapsObserved;
        private int _lastCompletedLaps = -1;

        /// <summary>True only for RaceRoom community and ranked multiplayer races.</summary>
        public static bool IsRaceSession(RaceSessionSample sample)
        {
            return sample != null
                   && sample.SessionType == SessionRace
                   && (sample.GameMode == ModeMultiplayer || sample.GameMode == ModeMultiplayerRanked);
        }

        /// <summary>
        /// Feed one frame. Returns a payload exactly once per race, otherwise null.
        /// Never throws; callers are on SimHub's data-update thread.
        /// </summary>
        public RaceResultPayload Observe(RaceSessionSample sample, DateTime nowUtc)
        {
            if (!IsRaceSession(sample))
            {
                Reset();
                return null;
            }

            if (sample.SessionPhase == PhaseGarage && _emitted)
            {
                Reset();
                return null;
            }

            if (!_active || SessionChanged(sample))
            {
                Reset();
                StartSession(sample);
            }

            // A second race can start without a garage frame in between.
            if (_startedAtUtc.HasValue && sample.LocalCompletedLaps < _lastCompletedLaps)
            {
                Reset();
                StartSession(sample);
            }

            // Keep the latest grid slot until the local car's own start is complete.
            // RaceRoom can shuffle the order while cars load in before the lights, and
            // staggered starts release later groups after the session is already green.
            if (!_localStartComplete)
                TrackGridPosition(sample);

            if (!_startedAtUtc.HasValue &&
                (sample.SessionPhase == PhaseGreen || sample.SessionPhase == PhaseCheckered))
            {
                BeginRace(sample, nowUtc);
            }

            if (!_startedAtUtc.HasValue)
                return null;

            // The start can complete after the session phase turns green.
            if (!_localStartComplete)
                TrackGridPosition(sample);

            TrackLaps(sample);
            TrackFinish(sample, nowUtc);

            bool checkered = sample.SessionPhase == PhaseCheckered;
            if (checkered && !_checkeredAtUtc.HasValue)
                _checkeredAtUtc = nowUtc;

            if (_emitted)
                return null;

            bool shouldEmit = false;

            if (_finishStatus != null &&
                string.Equals(_finishStatus, "Finished", StringComparison.Ordinal))
            {
                // A normal finish is final the moment RaceRoom reports it.
                shouldEmit = true;
            }
            else if (checkered && _checkeredAtUtc.HasValue)
            {
                // Give the local driver time to cross the line after the leader, and
                // give DNF/DNQ/DNS/DQ classifications time to settle at their final
                // position. Keep polling the position until this point.
                shouldEmit = nowUtc - _checkeredAtUtc.Value >= CheckeredGrace;
            }
            else if (_checkeredAtUtc.HasValue || sample.SessionPhase == PhaseGarage)
            {
                // Session left the checkered phase before the grace period elapsed.
                shouldEmit = true;
            }

            if (!shouldEmit)
                return null;

            _emitted = true;
            return BuildPayload(sample, nowUtc);
        }

        public void Reset()
        {
            _active = false;
            _emitted = false;
            _gameMode = 0;
            _sessionIteration = 0;
            _trackId = 0;
            _layoutId = 0;
            _numberOfLaps = 0;
            _trackName = null;
            _layoutName = null;
            _startedAtUtc = null;
            _finishedAtUtc = null;
            _checkeredAtUtc = null;
            _startPosition = null;
            _gridPosition = null;
            _localStartComplete = false;
            _finishPosition = null;
            _finishStatus = null;
            _startFieldFingerprint = null;
            _allLapsObserved = false;
            _lastCompletedLaps = -1;
            _lapTimes.Clear();
        }

        private void StartSession(RaceSessionSample sample)
        {
            _active = true;
            _gameMode = sample.GameMode;
            _sessionIteration = sample.SessionIteration;
            _trackId = sample.TrackId;
            _layoutId = sample.LayoutId;
            _numberOfLaps = sample.NumberOfLaps;
            _trackName = sample.TrackName;
            _layoutName = sample.LayoutName;
        }

        private bool SessionChanged(RaceSessionSample sample)
        {
            return sample.GameMode != _gameMode
                   || sample.SessionIteration != _sessionIteration
                   || sample.TrackId != _trackId
                   || sample.LayoutId != _layoutId
                   || sample.NumberOfLaps != _numberOfLaps;
        }

        private void BeginRace(RaceSessionSample sample, DateTime nowUtc)
        {
            _startedAtUtc = nowUtc;

            if (sample.SessionPhase == PhaseGreen && sample.LocalCompletedLaps == 0)
            {
                // Prefer the grid slot tracked while the field was still forming.
                _startPosition = _gridPosition ?? LocalPlace(sample);
                _startFieldFingerprint = Fingerprint(sample.Drivers);
                _allLapsObserved = true;
            }
            else
            {
                // Joined after the start, or the first frame was already checkered.
                _startPosition = null;
                _startFieldFingerprint = null;
                _allLapsObserved = false;
            }

            _lastCompletedLaps = sample.LocalCompletedLaps;
        }

        /// <summary>
        /// Tracks the local car's grid slot until its own start is complete. RaceRoom
        /// reports session green before every start group has gone green, so a single
        /// sample at the green phase can capture the order before late cars are placed.
        /// </summary>
        private void TrackGridPosition(RaceSessionSample sample)
        {
            // Gridwalk can still show the qualifying order, so wait for formation
            // before trusting the reported place. The green phase is included for
            // servers that skip straight from the garage to the start.
            if (sample.SessionPhase == PhaseFormation
                || sample.SessionPhase == PhaseCountdown
                || sample.SessionPhase == PhaseGreen
                || sample.SessionPhase == PhaseCheckered)
            {
                int? place = LocalPlace(sample);
                if (place.HasValue)
                    _gridPosition = place;
            }

            if (_startedAtUtc.HasValue && _allLapsObserved && _gridPosition.HasValue)
                _startPosition = _gridPosition;

            if (LocalStartComplete(sample))
                _localStartComplete = true;
        }

        private static int? LocalPlace(RaceSessionSample sample)
        {
            if (sample.LocalPosition > 0)
                return sample.LocalPosition;

            RaceDriverSample local = sample.LocalDriver;
            if (local != null && local.Place > 0)
                return local.Place;

            return null;
        }

        private static bool LocalStartComplete(RaceSessionSample sample)
        {
            RaceDriverSample local = sample.LocalDriver;
            bool hasStartPhase = local != null && local.StartPhase >= 0;
            bool hasStartLights = sample.LocalStartLights >= 0;

            // Staggered starts can have a later group waiting after the lights go green,
            // so prefer the local car's own start phase when RaceRoom provides it.
            if (hasStartPhase && local.StartPhase == StartPhaseGreen)
                return true;
            if (hasStartLights && sample.LocalStartLights == StartLightsGreen)
                return true;
            if (sample.LocalCompletedLaps > 0)
                return true;
            if (sample.SessionPhase == PhaseCheckered)
                return true;

            // The car moving means the start procedure has released it, even when
            // an older shared-memory version does not expose the start fields.
            if (sample.LocalCarSpeed > 5f)
                return true;

            // Older shared-memory versions do not expose the start procedure fields.
            if (!hasStartPhase && !hasStartLights)
                return sample.SessionPhase == PhaseGreen;

            return false;
        }

        private void TrackLaps(RaceSessionSample sample)
        {
            int current = sample.LocalCompletedLaps;

            if (_lastCompletedLaps < 0)
            {
                _lastCompletedLaps = current;
                return;
            }

            int delta = current - _lastCompletedLaps;
            if (delta == 1)
            {
                if (sample.PreviousLapTimeMs > 0)
                {
                    _lapTimes.Add(sample.PreviousLapTimeMs);
                }
                else
                {
                    _allLapsObserved = false;
                }
            }
            else if (delta > 1)
            {
                // Missed at least one lap transition; total time cannot be trusted.
                _allLapsObserved = false;
            }

            _lastCompletedLaps = current;
        }

        private void TrackFinish(RaceSessionSample sample, DateTime nowUtc)
        {
            if (_finishStatus == null)
            {
                string status = FinishStatusName(sample.LocalFinishStatus);
                if (status != null)
                {
                    _finishStatus = status;
                    _finishedAtUtc = nowUtc;
                }
            }

            // DQ/DNF can be reported before the final classification is published.
            // Keep the last positive position and update it while we wait to emit.
            if (_finishStatus != null)
            {
                int? place = LocalPlace(sample);
                if (place.HasValue)
                    _finishPosition = place;
            }
        }

        private RaceResultPayload BuildPayload(RaceSessionSample sample, DateTime nowUtc)
        {
            RaceDriverSample driver = sample.LocalDriver ?? new RaceDriverSample();

            return new RaceResultPayload
            {
                gameMode = GameModeFilter.Name(_gameMode),
                trackId = _trackId,
                layoutId = _layoutId,
                trackName = _trackName ?? "",
                layoutName = string.IsNullOrWhiteSpace(_layoutName) ? "Unknown layout" : _layoutName,
                sessionLaps = _numberOfLaps,
                startedAt = FormatUtc(_startedAtUtc ?? nowUtc),
                finishedAt = FormatUtc(_finishedAtUtc ?? nowUtc),
                fieldFingerprint = Fingerprint(sample.Drivers),
                startFieldFingerprint = _startFieldFingerprint,
                participantCount = CountHumans(sample.Drivers),
                driver = new RaceDriverResult
                {
                    raceRoomUserId = driver.UserId,
                    playerName = driver.Name ?? "",
                    carNumber = driver.CarNumber,
                    carId = driver.CarId,
                    carClassId = driver.CarClassId,
                    startPosition = _startPosition,
                    finishPosition = _finishPosition ??
                        (sample.LocalPosition > 0 ? (int?)sample.LocalPosition : null),
                    finishStatus = _finishStatus ?? "Unknown",
                    completedLaps = sample.LocalCompletedLaps,
                    bestLapMs = BestLapMs(sample, driver),
                    totalTimeMs = ComputeTotalTime(sample),
                    // RaceRoom exposes incident points for the local car only (-1 = N/A).
                    incidentPoints = sample.LocalIncidentPoints >= 0
                        ? (int?)sample.LocalIncidentPoints
                        : null,
                    maxIncidentPoints = sample.LocalMaxIncidentPoints >= 0
                        ? (int?)sample.LocalMaxIncidentPoints
                        : null
                }
            };
        }

        private static int? BestLapMs(RaceSessionSample sample, RaceDriverSample driver)
        {
            if (sample.LocalBestLapMs > 0)
                return sample.LocalBestLapMs;
            if (driver != null && driver.BestLapMs > 0)
                return driver.BestLapMs;
            return null;
        }

        private int? ComputeTotalTime(RaceSessionSample sample)
        {
            if (!string.Equals(_finishStatus, "Finished", StringComparison.Ordinal))
                return null;
            if (!_allLapsObserved)
                return null;

            int expectedLaps;
            if (_numberOfLaps > 0)
            {
                // Lap-based race: the advertised distance must be covered in full.
                if (sample.LocalCompletedLaps < _numberOfLaps)
                    return null;
                expectedLaps = _numberOfLaps;
            }
            else
            {
                // Time-based race: RaceRoom has no lap target, so the driver's own completed
                // laps are the distance. A finished driver has crossed the line one last time.
                expectedLaps = sample.LocalCompletedLaps;
                if (expectedLaps <= 0)
                    return null;
            }

            if (_lapTimes.Count != expectedLaps)
                return null;

            long total = 0;
            for (int i = 0; i < _lapTimes.Count; i++)
                total += _lapTimes[i];

            if (total <= 0 || total > int.MaxValue)
                return null;

            return (int)total;
        }

        private static int CountHumans(List<RaceDriverSample> drivers)
        {
            if (drivers == null)
                return 0;

            int count = 0;
            for (int i = 0; i < drivers.Count; i++)
            {
                RaceDriverSample driver = drivers[i];
                if (driver != null && driver.UserId > 0)
                    count++;
            }
            return count;
        }

        /// <summary>
        /// Correlation aid for the worker: a hash of the sorted human driver IDs.
        /// It never leaves the bot's database, and no other driver details are uploaded.
        /// </summary>
        public static string Fingerprint(List<RaceDriverSample> drivers)
        {
            var ids = new List<int>();
            if (drivers != null)
            {
                for (int i = 0; i < drivers.Count; i++)
                {
                    RaceDriverSample driver = drivers[i];
                    if (driver != null && driver.UserId > 0)
                        ids.Add(driver.UserId);
                }
            }
            ids.Sort();

            var text = new StringBuilder(ids.Count * 10);
            for (int i = 0; i < ids.Count; i++)
            {
                text.Append(ids[i].ToString(CultureInfo.InvariantCulture)).Append('\n');
            }

            using (var sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(text.ToString()));
                var hex = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                    hex.Append(hash[i].ToString("x2", CultureInfo.InvariantCulture));
                return hex.ToString();
            }
        }

        private static string FinishStatusName(int status)
        {
            // R3E.Constant.FinishStatus: -1 unavailable, 0 still on track,
            // 1 finished, 2 DNF, 3 DNQ, 4 DNS, 5 DQ.
            switch (status)
            {
                case 1: return "Finished";
                case 2: return "DNF";
                case 3: return "DNQ";
                case 4: return "DNS";
                case 5: return "DQ";
                default: return null;
            }
        }

        private static string FormatUtc(DateTime value)
        {
            return value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }
    }
}
