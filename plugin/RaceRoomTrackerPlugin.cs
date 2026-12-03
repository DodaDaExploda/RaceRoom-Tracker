using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using GameReaderCommon;
using SimHub.Plugins;
using WoteverCommon;

namespace RaceRoomTracker.Plugin
{
    /// <summary>
    /// RaceRoom-only plugin: uploads valid leaderboard-challenge laps and each connected
    /// member's own result from community and ranked races. DataUpdate stays
    /// allocation-light and never performs network I/O.
    /// </summary>
    [PluginDescription("Uploads RaceRoom laps and race results to the RaceRoom Tracker bot.")]
    [PluginAuthor("RaceRoom Tracker")]
    [PluginName("RaceRoom Tracker")]
    public class RaceRoomTrackerPlugin : IPlugin, IDataPlugin, IWPFSettingsV2
    {
        public PluginSettings Settings { get; private set; }
        public UploadQueue Uploader { get; private set; }

        private readonly RaceSessionTracker _raceTracker = new RaceSessionTracker();

        /// <summary>Instance of the current plugin manager.</summary>
        public PluginManager PluginManager { get; set; }

        // No bundled icon resource: SimHub falls back to the PluginName title.
        public System.Windows.Media.ImageSource PictureIcon
        {
            get { return null; }
        }

        public string LeftMenuTitle
        {
            get { return "RaceRoom Tracker"; }
        }

        // Bounded dedupe window for LapId (and deterministic fallback IDs).
        private readonly HashSet<Guid> _processedIds = new HashSet<Guid>();
        private readonly Queue<Guid> _processedOrder = new Queue<Guid>();
        private readonly object _processedLock = new object();
        private int _dataErrorLogCounter;

        // Throttled diagnostics for the "why was this lap skipped?" investigation.
        private int _lastSkipLogTick = -10000;
        private string _lastSkipReason = "";

        public void Init(PluginManager pluginManager)
        {
            SimHub.Logging.Current.Info("RaceRoom Tracker: starting.");

            Settings = ReadSettings(pluginManager);
            NormalizeSettings();

            Uploader = new UploadQueue();
            Uploader.Configure(Settings.BotBaseUrl, Settings.Tokens, Settings.TimeoutSeconds, Settings.MaxQueueSize);
            Uploader.Start();

            // Expose simple status properties to dashboards / formulas.
            this.AttachDelegate(name: "RaceRoomTrackerStatus", valueProvider: () => Uploader.LastStatus);
            this.AttachDelegate(name: "RaceRoomTrackerTargets", valueProvider: () => Uploader.TargetCount);
            this.AttachDelegate(name: "RaceRoomTrackerQueued", valueProvider: () => Uploader.QueuedCount);
            this.AttachDelegate(name: "RaceRoomTrackerSent", valueProvider: () => Uploader.SentCount);
            this.AttachDelegate(name: "RaceRoomTrackerFailed", valueProvider: () => Uploader.FailedCount);

            // Keep the original delegate names so existing dashboards keep working.
            this.AttachDelegate(name: "LapTimerStatus", valueProvider: () => Uploader.LastStatus);
            this.AttachDelegate(name: "LapTimerTargets", valueProvider: () => Uploader.TargetCount);
            this.AttachDelegate(name: "LapTimerQueued", valueProvider: () => Uploader.QueuedCount);
            this.AttachDelegate(name: "LapTimerSent", valueProvider: () => Uploader.SentCount);
            this.AttachDelegate(name: "LapTimerFailed", valueProvider: () => Uploader.FailedCount);

            this.AddEvent("RaceUploadQueued");
            this.AddEvent("LapUploadQueued");

            // Async health check; AddAction itself must return immediately.
            this.AddAction(
                actionName: "TestConnection",
                actionStart: (a, b) => StartTestConnection(),
                actionEnd: null);

            Save();
            SimHub.Logging.Current.Info("RaceRoom Tracker: started.");
        }

        /// <summary>
        /// SimHub stores common settings as "&lt;plugin class name&gt;.GeneralSettings.json".
        /// The class was renamed from RaceRoomLapPlugin, so import the old file once to keep
        /// existing bot URLs and link tokens.
        /// </summary>
        private PluginSettings ReadSettings(PluginManager pluginManager)
        {
            try
            {
                string newPath = pluginManager.GetCommonStoragePath(
                    true,
                    "RaceRoomTrackerPlugin.GeneralSettings.json");
                if (File.Exists(newPath))
                {
                    return this.ReadCommonSettings<PluginSettings>(
                        "GeneralSettings",
                        () => new PluginSettings());
                }

                string legacyPath = pluginManager.GetCommonStoragePath(
                    true,
                    "RaceRoomLapPlugin.GeneralSettings.json");
                if (!File.Exists(legacyPath))
                {
                    return this.ReadCommonSettings<PluginSettings>(
                        "GeneralSettings",
                        () => new PluginSettings());
                }

                PluginSettings migrated = JsonExtensions.FromJsonFile<PluginSettings>(legacyPath);
                if (migrated == null)
                {
                    return this.ReadCommonSettings<PluginSettings>(
                        "GeneralSettings",
                        () => new PluginSettings());
                }

                migrated.Normalize();
                this.SaveCommonSettings("GeneralSettings", migrated);
                SimHub.Logging.Current.Info(
                    "RaceRoom Tracker: imported settings from " + legacyPath);
                return migrated;
            }
            catch (Exception ex)
            {
                SafeLogError("RaceRoom Tracker settings migration failed: " + ex.Message);
                return this.ReadCommonSettings<PluginSettings>(
                    "GeneralSettings",
                    () => new PluginSettings());
            }
        }

        public void End(PluginManager pluginManager)
        {
            try
            {
                Save();
                if (Uploader != null)
                    Uploader.Stop();
            }
            catch (Exception ex)
            {
                SafeLogError("RaceRoom Tracker End error: " + ex.Message);
            }

            SimHub.Logging.Current.Info("RaceRoom Tracker: stopped.");
        }

        public System.Windows.Controls.Control GetWPFSettingsControl(PluginManager pluginManager)
        {
            return new SettingsControl(this);
        }

        /// <summary>
        /// Called once per SimHub data update. This is the hot path: enqueue only,
        /// wrap everything in try/catch, and never block or throw.
        /// </summary>
        public void DataUpdate(PluginManager pluginManager, ref GameData data)
        {
            try
            {
                if (Settings == null || Uploader == null || !Settings.Enabled)
                {
                    LogSkip("plugin disabled or not initialized");
                    return;
                }

                string gameFlags = "running=" + data.GameRunning +
                                    " paused=" + data.GamePaused +
                                    " menu=" + data.GameInMenu +
                                    " replay=" + data.GameReplay;
                if (!data.GameRunning || data.GamePaused || data.GameInMenu || data.GameReplay)
                {
                    LogSkip("game flags: " + gameFlags);
                    return;
                }

                if (!IsRaceRoom(data))
                {
                    LogSkip("game identity is not RaceRoom: name='" + (data.GameName ?? "") +
                            "' variant='" + (data.GameReaderVariant ?? "") + "'");
                    return;
                }

                if (!HasConfiguredTargets())
                {
                    LogSkip("bot URL is empty or no link tokens are configured");
                    return;
                }

                if (data.NewData == null)
                {
                    LogSkip("NewData is null");
                    return;
                }

                // StatusDataBase.Spectating is the non-obsolete source for this flag.
                if (data.NewData.Spectating)
                {
                    LogSkip("spectating");
                    return;
                }

                object rawData = null;
                try
                {
                    rawData = data.NewData.GetRawDataObject();
                }
                catch (Exception)
                {
                    // Raw data is optional; normalized fields below are always available.
                }

                RaceRoomSnapshot snapshot = RaceRoomDataReader.TryRead(rawData, Settings.PreferRaceRoomSharedMemory);

                // Shared memory is required to prove the game mode/session for both paths.
                if (snapshot == null)
                {
                    LogSkip("RaceRoom shared-memory GameMode unavailable");
                    return;
                }

                // Community and ranked races upload one result for the local driver.
                // This runs before the leaderboard-only lap filter because race sessions
                // are not personal-best sessions.
                if (Settings.ReportRaces)
                {
                    RaceSessionSample raceSample = RaceRoomDataReader.TryReadRaceSession(rawData);
                    RaceResultPayload racePayload = _raceTracker.Observe(raceSample, DateTime.UtcNow);
                    if (racePayload != null)
                    {
                        if (racePayload.driver != null)
                        {
                            StatusDataBase normalized = data.NewData;
                            racePayload.driver.carName = FirstNonEmpty(normalized.CarModel);
                            racePayload.driver.carClassName = FirstNonEmpty(
                                ClassNameFromNormalized(normalized.CarClass),
                                "Unknown class");
                        }

                        if (Uploader.TryEnqueue(racePayload))
                        {
                            SimHub.Logging.Current.Info(
                                "RaceRoom Tracker enqueued race result | " + racePayload.gameMode +
                                " | " + racePayload.trackName + " " + racePayload.layoutName +
                                " | " + racePayload.driver.playerName);
                            this.TriggerEvent("RaceUploadQueued");
                        }
                        else
                        {
                            SimHub.Logging.Current.Error(
                                "RaceRoom Tracker could not enqueue race result (queue full)");
                        }
                    }
                }

                // PB uploads are leaderboard-only.
                if (!GameModeFilter.IsAllowed(snapshot.GameMode))
                {
                    LogSkip("excluded RaceRoom game mode: " + GameModeFilter.Name(snapshot.GameMode) +
                            " (" + snapshot.GameMode.ToString(CultureInfo.InvariantCulture) + ")");
                    return;
                }

                List<LapHistoryEntry> history = data.NewData.SessionLapHistory;
                if (history == null || history.Count == 0)
                {
                    LogSkip("SessionLapHistory is empty; " + gameFlags);
                    return;
                }

                int queueLimit = Settings.MaxQueueSize < 1 ? 100 : Settings.MaxQueueSize;
                int processedLimit = Math.Max(200, queueLimit * 2);

                for (int i = 0; i < history.Count; i++)
                {
                    LapHistoryEntry entry = history[i];
                    if (entry == null || !entry.IsValid)
                        continue;

                    Guid lapId = entry.LapId;
                    if (lapId == Guid.Empty)
                        lapId = MakeFallbackId(entry, snapshot, data);

                    if (!TryMarkProcessed(lapId, processedLimit))
                        continue;

                    LapPayload payload = BuildPayload(entry, lapId, data, snapshot);
                    if (Uploader.TryEnqueue(payload))
                    {
                        SimHub.Logging.Current.Info(
                            "RaceRoom Tracker enqueued lap " + lapId.ToString("D") +
                            " | ms=" + payload.lapTimeMs.ToString(CultureInfo.InvariantCulture) +
                            " | history=" + history.Count.ToString(CultureInfo.InvariantCulture) +
                            " | " + gameFlags);
                        this.TriggerEvent("LapUploadQueued");
                    }
                    else
                    {
                        SimHub.Logging.Current.Error(
                            "RaceRoom Tracker could not enqueue lap " + lapId.ToString("D") +
                            " (queue full)");
                    }
                }
            }
            catch (Exception ex)
            {
                LogDataUpdateError(ex);
            }
        }

        /// <summary>Persist settings and push the current connection values into the uploader.</summary>
        public void Save()
        {
            if (Settings == null)
                return;

            NormalizeSettings();
            if (Uploader != null)
                Uploader.Configure(Settings.BotBaseUrl, Settings.Tokens, Settings.TimeoutSeconds, Settings.MaxQueueSize);

            try
            {
                this.SaveCommonSettings("GeneralSettings", Settings);
            }
            catch (Exception ex)
            {
                SafeLogError("RaceRoom Tracker SaveCommonSettings error: " + ex.Message);
            }
        }

        public Task<string> TestConnectionAsync()
        {
            if (Uploader == null)
                return Task.FromResult("Uploader is not running.");

            return Uploader.TestConnectionAsync();
        }

        private void StartTestConnection()
        {
            UploadQueue uploader = Uploader;
            if (uploader == null)
                return;

            uploader.TestConnectionAsync().ContinueWith(t =>
            {
                try
                {
                    string result;
                    if (t.Status == TaskStatus.RanToCompletion)
                    {
                        result = t.Result;
                    }
                    else
                    {
                        Exception error = t.Exception == null ? null : t.Exception.GetBaseException();
                        result = "FAIL: " + (error == null ? "unknown error" : error.Message);
                    }
                    SimHub.Logging.Current.Info("RaceRoom Tracker TestConnection: " + result);
                }
                catch (Exception) { }
            }, TaskContinuationOptions.None);
        }

        private static bool IsRaceRoom(GameData data)
        {
            string identity = (data.GameName ?? "") + " " + (data.GameReaderVariant ?? "");
            return identity.IndexOf("RaceRoom", StringComparison.OrdinalIgnoreCase) >= 0
                   || identity.IndexOf("R3E", StringComparison.OrdinalIgnoreCase) >= 0
                   || identity.IndexOf("RREReader", StringComparison.OrdinalIgnoreCase) >= 0
                   || identity.IndexOf("RRRE", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private LapPayload BuildPayload(LapHistoryEntry entry, Guid lapId, GameData data, RaceRoomSnapshot rr)
        {
            StatusDataBase normalized = data.NewData;

            int trackId = rr != null ? rr.TrackId : ParseIntOrZero(normalized.TrackId);
            int layoutId = rr != null ? rr.LayoutId : ParseLayoutFromConfig(normalized.TrackIdWithConfig);
            int carId = rr != null ? rr.CarId : ParseIntOrZero(normalized.CarId);
            int carClassId = rr != null ? rr.CarClassId : ParseIntOrZero(normalized.CarClass);
            int? raceRoomUserId = rr != null ? rr.RaceRoomUserId : null;

            string playerName = FirstNonEmpty(
                Settings.DriverOverride,
                rr == null ? null : rr.PlayerName,
                rr == null ? null : rr.DriverName,
                normalized.PlayerName);

            string trackName = FirstNonEmpty(
                rr == null ? null : rr.TrackName,
                normalized.TrackNameWithConfig,
                normalized.TrackName);

            string layoutName = FirstNonEmpty(
                rr == null ? null : rr.LayoutName,
                "Unknown layout");

            string carClassName = FirstNonEmpty(
                ClassNameFromNormalized(normalized.CarClass),
                "Unknown class");

            string sessionType = FirstNonEmpty(
                rr == null ? null : rr.SessionName,
                normalized.SessionTypeName,
                "Unknown");

            // Guard against impossible TimeSpan values so the int cast is always safe.
            double lapMs = entry.Laptime.TotalMilliseconds;
            if (double.IsNaN(lapMs) || lapMs < 0)
                lapMs = 0;
            if (lapMs > int.MaxValue)
                lapMs = int.MaxValue;

            return new LapPayload
            {
                lapId = lapId.ToString("D"),
                trackId = trackId,
                layoutId = layoutId,
                trackName = trackName,
                layoutName = layoutName,
                carId = carId,
                carClassId = carClassId,
                carName = FirstNonEmpty(normalized.CarModel),
                carClassName = carClassName,
                raceRoomUserId = raceRoomUserId,
                playerName = playerName,
                lapTimeMs = (int)Math.Round(lapMs, MidpointRounding.AwayFromZero),
                isValid = true, // invalid laps are filtered out before a payload is built
                sessionType = sessionType,
                gameMode = GameModeFilter.Name(rr == null ? GameModeFilter.LeaderboardChallenge : rr.GameMode),
                recordedAt = FormatUtc(entry.RecordedAt)
            };
        }

        /// <summary>
        /// SimHub normally supplies a Guid, but older data frames may use Guid.Empty.
        /// MD5 is used only to derive a stable identifier, not for security.
        /// </summary>
        private Guid MakeFallbackId(LapHistoryEntry entry, RaceRoomSnapshot rr, GameData data)
        {
            StatusDataBase normalized = data.NewData;

            string user = FirstNonEmpty(
                Settings.DriverOverride,
                rr == null ? null : rr.PlayerName,
                rr == null ? null : rr.DriverName,
                normalized.PlayerName);
            string track = rr != null
                ? rr.TrackId.ToString(CultureInfo.InvariantCulture)
                : (normalized.TrackId ?? "");
            string layout = rr != null
                ? rr.LayoutId.ToString(CultureInfo.InvariantCulture)
                : (normalized.TrackIdWithConfig ?? "");
            string car = rr != null
                ? rr.CarId.ToString(CultureInfo.InvariantCulture)
                : (normalized.CarId ?? "");
            string lapTime = entry.Laptime.Ticks.ToString(CultureInfo.InvariantCulture);
            string recordedAt = entry.RecordedAt.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);

            string key = string.Join("\u001f", new[] { user, track, layout, car, lapTime, recordedAt });

            using (var md5 = System.Security.Cryptography.MD5.Create())
            {
                byte[] hash = md5.ComputeHash(Encoding.UTF8.GetBytes(key));
                var guidBytes = new byte[16];
                Array.Copy(hash, guidBytes, guidBytes.Length);
                return new Guid(guidBytes);
            }
        }

        private bool TryMarkProcessed(Guid lapId, int maxEntries)
        {
            lock (_processedLock)
            {
                if (_processedIds.Contains(lapId))
                    return false;

                _processedIds.Add(lapId);
                _processedOrder.Enqueue(lapId);

                while (_processedIds.Count > maxEntries && _processedOrder.Count > 0)
                {
                    Guid oldest = _processedOrder.Dequeue();
                    _processedIds.Remove(oldest);
                }

                return true;
            }
        }

        /// <summary>True when there is a bot URL and at least one non-empty link token.</summary>
        private bool HasConfiguredTargets()
        {
            if (string.IsNullOrWhiteSpace(Settings.BotBaseUrl) || Settings.Tokens == null)
                return false;

            foreach (TokenProfile profile in Settings.Tokens)
            {
                if (profile != null && !string.IsNullOrWhiteSpace(profile.Token))
                    return true;
            }
            return false;
        }

        private void NormalizeSettings()
        {
            Settings.Normalize();
        }

        /// <summary>
        /// Throttled diagnostic logging. Repeated identical skip reasons are logged at most
        /// once every five seconds so a running game does not flood SimHub's log file.
        /// </summary>
        private void LogSkip(string reason)
        {
            try
            {
                int now = Environment.TickCount;
                bool sameReason = string.Equals(reason, _lastSkipReason, StringComparison.Ordinal);
                if (sameReason && unchecked(now - _lastSkipLogTick) < 5000)
                    return;

                _lastSkipReason = reason ?? "";
                _lastSkipLogTick = now;
                SimHub.Logging.Current.Info("RaceRoom Tracker skip: " + (reason ?? "unknown"));
            }
            catch (Exception)
            {
                // Logging must never break the data update path.
            }
        }

        private void LogDataUpdateError(Exception ex)
        {
            try
            {
                int count = Interlocked.Increment(ref _dataErrorLogCounter);
                if (count == 1 || count % 50 == 0)
                    SimHub.Logging.Current.Error("RaceRoom Tracker DataUpdate error: " + ex.Message, ex);
            }
            catch (Exception) { }
        }

        private static void SafeLogError(string message)
        {
            try
            {
                SimHub.Logging.Current.Error(message);
            }
            catch (Exception) { }
        }

        private static string FirstNonEmpty(params string[] values)
        {
            if (values == null)
                return "";

            foreach (string value in values)
            {
                if (!string.IsNullOrWhiteSpace(value))
                    return value;
            }
            return "";
        }

        /// <summary>
        /// SimHub sometimes exposes a car class as a readable name and sometimes as an ID.
        /// Only readable values are useful in Discord output; numeric values are handled by ID.
        /// </summary>
        private static string ClassNameFromNormalized(string text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return "";

            string value = text.Trim();
            int parsed;
            if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                return "";

            return value;
        }

        private static int ParseIntOrZero(string text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return 0;

            string value = text.Trim();
            int parsed;
            if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                return parsed;

            // Normalized IDs can be composite, e.g. "41|2". Take the leading number.
            int end = 0;
            while (end < value.Length && char.IsDigit(value[end]))
                end++;
            if (end > 0 && int.TryParse(value.Substring(0, end), NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                return parsed;

            return 0;
        }

        private static int ParseLayoutFromConfig(string text)
        {
            if (string.IsNullOrWhiteSpace(text))
                return 0;

            string value = text.Trim();
            int separator = value.IndexOfAny(new[] { '|', '-', '_', ':', '/' });
            if (separator >= 0 && separator + 1 < value.Length)
                return ParseIntOrZero(value.Substring(separator + 1));

            return 0;
        }

        private static string FormatUtc(DateTime value)
        {
            // Worker expects an ISO-8601 UTC timestamp with milliseconds and a trailing Z.
            return value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }
    }
}
