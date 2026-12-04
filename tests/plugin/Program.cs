using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace RaceRoomTracker.Plugin.Tests
{
    /// <summary>
    /// Dependency-free checks for link-token migration and multi-server upload behaviour.
    /// Run the built .exe, or build this project from Visual Studio / MSBuild.
    /// </summary>
    internal static class Program
    {
        private static int _failures;

        private static int Main()
        {
            RunAsync().GetAwaiter().GetResult();
            Console.WriteLine(_failures == 0
                ? "All plugin tests passed."
                : _failures.ToString() + " plugin test(s) failed.");
            return _failures == 0 ? 0 : 1;
        }

        private static async Task RunAsync()
        {
            TestLegacyMigration();
            TestNormalizeAddsIdsAndNames();
            TestGameModeFilter();
            TestGameModePayload();
            TestNamePayload();
            TestRacePayloadJson();
            TestRaceTrackerCapturesFullRace();
            TestRaceTrackerKeepsStartFingerprintWhenFieldChanges();
            TestRaceTrackerOmitsTotalWhenJoinedLate();
            TestRaceTrackerReportsTimeBasedTotal();
            TestRaceTrackerReportsDnf();
            TestRaceTrackerUsesFinalGridSlot();
            TestRaceTrackerLocksGridWhenCarMoves();
            TestRaceTrackerWaitsForDisqualifiedPosition();
            TestRaceTrackerEmitsOnceAtCheckered();
            TestRaceTrackerWaitsForLateFinisher();
            TestRaceTrackerOmitsTotalWhenNeverFinishes();
            TestRaceTrackerIgnoresNonRaceSessions();
            await TestTwoTokensAndRemovalAsync().ConfigureAwait(false);
            await TestRaceUploadAsync().ConfigureAwait(false);
        }

        private static void TestLegacyMigration()
        {
            var settings = new PluginSettings
            {
                LinkToken = " legacy-token ",
                Tokens = new List<TokenProfile>()
            };

            settings.Normalize();
            Check(settings.Tokens.Count == 1, "legacy token becomes one server");
            Check(settings.Tokens[0].Token == "legacy-token", "legacy token is trimmed");
            Check(settings.Tokens[0].Name == "Discord server", "legacy server is named");
            Check(settings.Tokens[0].Id.Length > 0, "migrated server gets an id");
            Check(settings.LinkToken == "", "legacy field is cleared");

            settings.Normalize();
            Check(settings.Tokens.Count == 1, "migration is idempotent");
        }

        private static void TestNormalizeAddsIdsAndNames()
        {
            var settings = new PluginSettings
            {
                Tokens = new List<TokenProfile>
                {
                    new TokenProfile { Token = " one " },
                    new TokenProfile { Id = "fixed-id", Name = "  ", Token = "two" }
                }
            };

            settings.Normalize();
            Check(settings.Tokens[0].Name == "Server 1", "blank name gets default");
            Check(settings.Tokens[0].Id.Length > 0, "blank id is generated");
            Check(settings.Tokens[0].Token == "one", "token is trimmed");
            Check(settings.Tokens[1].Name == "Server 2", "second blank name is numbered");
            Check(settings.Tokens[1].Id == "fixed-id", "explicit id is preserved");
        }

        private static async Task TestTwoTokensAndRemovalAsync()
        {
            using (var server = new RecordingServer())
            {
                server.Start();
                string url = "http://127.0.0.1:" + server.Port.ToString();

                var profiles = new List<TokenProfile>
                {
                    new TokenProfile { Id = "a", Name = "Test A", Token = "alpha" },
                    new TokenProfile { Id = "b", Name = "Test B", Token = "beta" }
                };

                var uploader = new UploadQueue();
                uploader.Configure(url, profiles, 5, 10);
                Check(uploader.TargetCount == 2, "two configured targets");
                uploader.Start();

                Check(uploader.TryEnqueue(MakePayload("11111111-1111-1111-1111-111111111111", 49000)),
                    "enqueue first lap");
                Check(WaitUntil(() => uploader.SentCount == 2, 10000), "two successful deliveries");

                List<RecordedRequest> lapRequests = server.Snapshot()
                    .Where(r => r.Path == "/api/laps").ToList();
                Check(lapRequests.Count == 2, "one lap produces two POSTs");
                Check(lapRequests.Count(r => r.Authorization == "Bearer alpha") == 1, "alpha token used once");
                Check(lapRequests.Count(r => r.Authorization == "Bearer beta") == 1, "beta token used once");
                Check(lapRequests.Count == 2 && lapRequests[0].Body == lapRequests[1].Body,
                    "same payload sent to both, not batched");

                IList<TokenUploadStatus> statuses = uploader.GetTargetStatuses();
                Check(statuses.Count == 2 && statuses[0].SentCount == 1 && statuses[1].SentCount == 1,
                    "per-token counters");

                string health = await uploader.TestConnectionAsync().ConfigureAwait(false);
                Check(health.Contains("[Test A] OK") && health.Contains("[Test B] OK"),
                    "health check reports each token: " + health);

                profiles[0].Name = "Renamed A";
                uploader.Configure(url, profiles, 5, 10);
                statuses = uploader.GetTargetStatuses();
                Check(statuses.Count == 2 && statuses[0].Name == "Renamed A" && statuses[0].SentCount == 1,
                    "rename preserves per-token counters");

                profiles.RemoveAt(1);
                uploader.Configure(url, profiles, 5, 10);
                Check(uploader.TargetCount == 1, "target count drops after remove");

                int before = server.Snapshot().Count(r => r.Path == "/api/laps");
                Check(uploader.TryEnqueue(MakePayload("22222222-2222-2222-2222-222222222222", 50000)),
                    "enqueue second lap");
                Check(WaitUntil(() => uploader.SentCount == 3, 10000), "third delivery after removal");
                int after = server.Snapshot().Count(r => r.Path == "/api/laps");
                Check(after == before + 1, "removed token receives no further POSTs");

                uploader.Stop();
            }
        }

        private static void TestGameModeFilter()
        {
            Check(GameModeFilter.IsAllowed(GameModeFilter.LeaderboardChallenge),
                "LeaderboardChallenge is allowed");
            Check(!GameModeFilter.IsAllowed(0), "TrackTest is excluded");
            Check(!GameModeFilter.IsAllowed(3), "SingleRace is excluded");
            Check(!GameModeFilter.IsAllowed(5), "Multiplayer is excluded from PB uploads");
            Check(!GameModeFilter.IsAllowed(7), "TryBeforeYouBuy is excluded");
            Check(!GameModeFilter.IsAllowed(-1), "Unavailable is excluded");
            Check(GameModeFilter.IsRaceMode(5), "community multiplayer races are reported");
            Check(GameModeFilter.IsRaceMode(6), "ranked multiplayer races are reported");
            Check(!GameModeFilter.IsRaceMode(1), "leaderboard challenge is not a race report");
            Check(GameModeFilter.Name(1) == "LeaderboardChallenge", "game mode name is readable");
            Check(GameModeFilter.Name(6) == "MultiplayerRanked", "ranked mode name is readable");
        }

        private static void TestRacePayloadJson()
        {
            RaceResultPayload payload = MakeRacePayload();
            string json = payload.ToJson();

            Check(payload.Endpoint == "/api/races", "race payload uses the race endpoint");
            Check(json.Contains("\"gameMode\":\"MultiplayerRanked\""), "race payload has game mode");
            Check(json.Contains("\"startedAt\":\"2026-11-30T18:00:00.000Z\""), "race payload has start");
            Check(json.Contains("\"startPosition\":4"), "race payload has start position");
            Check(json.Contains("\"finishPosition\":2"), "race payload has finish position");
            Check(json.Contains("\"finishStatus\":\"Finished\""), "race payload has finish status");
            Check(json.Contains("\"totalTimeMs\":93000"), "race payload has total time");
            Check(json.Contains("\"incidentPoints\":4"), "race payload has incident points");
            Check(json.Contains("\"maxIncidentPoints\":10"), "race payload has incident limit");
            Check(json.Contains("\"fieldFingerprint\":\"" + new string('a', 64) + "\""), "race payload has finish fingerprint");
            Check(json.Contains("\"startFieldFingerprint\":\"" + new string('b', 64) + "\""), "race payload has start fingerprint");
            Check(json.Contains("\"driver\":{"), "race payload nests the driver result");

            var noTotal = MakeRacePayload();
            noTotal.driver.totalTimeMs = null;
            noTotal.driver.incidentPoints = null;
            noTotal.startFieldFingerprint = null;
            string noTotalJson = noTotal.ToJson();
            Check(noTotalJson.Contains("\"totalTimeMs\":null"), "missing total time is null");
            Check(noTotalJson.Contains("\"incidentPoints\":null"), "missing incidents are null");
            Check(noTotalJson.Contains("\"startFieldFingerprint\":null"), "missing start fingerprint is null");
        }

        private static void TestRaceTrackerCapturesFullRace()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 18, 0, 0, DateTimeKind.Utc);

            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(5, 0, 4, 0, 0, 30000));
            Check(payload == null, "green flag does not emit");

            ObserveRace(tracker, ref now, RaceSample(5, 1, 3, 0, 30000, 30000));
            ObserveRace(tracker, ref now, RaceSample(5, 2, 2, 0, 31000, 30000));
            payload = ObserveRace(tracker, ref now, RaceSample(6, 3, 2, 1, 32000, 30000));

            Check(payload != null, "finished race emits once");
            if (payload == null) return;
            Check(payload.gameMode == "MultiplayerRanked", "ranked mode is reported");
            Check(payload.driver.startPosition == 4, "start position captured at green");
            Check(payload.driver.finishPosition == 2, "finish position captured");
            Check(payload.driver.finishStatus == "Finished", "finish status captured");
            Check(payload.driver.bestLapMs == 30000, "best lap captured");
            Check(payload.driver.totalTimeMs == 93000, "total time is the sum of observed laps");
            Check(payload.driver.incidentPoints == 4, "local incident points are captured");
            Check(payload.driver.maxIncidentPoints == 10, "server incident limit is captured");
            Check(payload.sessionLaps == 3, "race distance is included");
            Check(payload.participantCount == 2, "human field size is included");
            Check(payload.fieldFingerprint.Length == 64, "field fingerprint is a sha-256 hex string");
            Check(payload.startFieldFingerprint != null && payload.startFieldFingerprint.Length == 64, "start field fingerprint is a sha-256 hex string");
            Check(payload.startFieldFingerprint == payload.fieldFingerprint, "stable field keeps start and finish fingerprints equal");
            Check(payload.startedAt == "2026-11-30T18:00:00.000Z", "green time is the start time");
        }

        private static void TestRaceTrackerKeepsStartFingerprintWhenFieldChanges()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 18, 30, 0, DateTimeKind.Utc);

            RaceSessionSample green = RaceSample(5, 0, 4, 0, 0, 30000);
            RaceResultPayload payload = ObserveRace(tracker, ref now, green);
            Check(payload == null, "field-change race does not emit at green");

            ObserveRace(tracker, ref now, RaceSample(5, 1, 3, 0, 30000, 30000));
            ObserveRace(tracker, ref now, RaceSample(5, 2, 2, 0, 31000, 30000));

            RaceSessionSample finish = RaceSample(6, 3, 2, 1, 32000, 30000);
            finish.Drivers.RemoveAll(d => d.UserId != 101);
            payload = ObserveRace(tracker, ref now, finish);

            Check(payload != null, "field-change race emits at finish");
            if (payload == null) return;
            Check(payload.startFieldFingerprint != null, "start fingerprint captured at green");
            Check(payload.fieldFingerprint != null, "finish fingerprint captured at emit");
            Check(payload.startFieldFingerprint != payload.fieldFingerprint, "disconnect changes finish fingerprint but keeps start fingerprint");
        }

        private static void TestRaceTrackerOmitsTotalWhenJoinedLate()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 19, 0, 0, DateTimeKind.Utc);

            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(5, 1, 6, 0, 0, 31000));
            Check(payload == null, "joined mid-race does not emit immediately");

            ObserveRace(tracker, ref now, RaceSample(5, 2, 5, 0, 31000, 31000));
            payload = ObserveRace(tracker, ref now, RaceSample(6, 3, 5, 1, 32000, 31000));

            Check(payload != null, "late join still reports the result");
            if (payload == null) return;
            Check(payload.driver.startPosition == null, "start position is unknown when joined late");
            Check(payload.startFieldFingerprint == null, "start fingerprint is unknown when joined late");
            Check(payload.fieldFingerprint.Length == 64, "finish fingerprint is still reported when joined late");
            Check(payload.driver.totalTimeMs == null, "total time is omitted without every lap");
            Check(payload.driver.bestLapMs == 31000, "best lap is still reported");
        }

        private static void TestRaceTrackerReportsTimeBasedTotal()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 19, 30, 0, DateTimeKind.Utc);

            Check(ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 0, 3, 0, 0, 30000))) == null,
                "time-based green does not emit");

            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 1, 2, 0, 30000, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 2, 2, 0, 31000, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 3, 2, 0, 29000, 29000)));
            RaceResultPayload payload = ObserveRace(
                tracker, ref now, TimeBasedSample(RaceSample(6, 3, 2, 1, 29000, 29000)));

            Check(payload != null, "time-based finish emits");
            if (payload == null) return;
            Check(payload.sessionLaps == 0, "time-based race has no lap target");
            Check(payload.driver.totalTimeMs == 90000, "time-based total is the sum of observed laps");
        }

        private static RaceSessionSample TimeBasedSample(RaceSessionSample sample)
        {
            sample.NumberOfLaps = 0;
            return sample;
        }

        private static void TestRaceTrackerReportsDnf()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 0, 0, DateTimeKind.Utc);

            ObserveRace(tracker, ref now, RaceSample(5, 0, 4, 0, 0, 0));
            ObserveRace(tracker, ref now, RaceSample(5, 1, 8, 0, 0, 0));
            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(5, 1, 9, 2, 0, 0));

            Check(payload == null, "DNF waits for the final classification");
            ObserveRace(tracker, ref now, RaceSample(6, 1, 12, 2, 0, 0));
            now = now.AddSeconds(126);
            payload = ObserveRace(tracker, ref now, RaceSample(6, 1, 12, 2, 0, 0));

            Check(payload != null, "DNF emits after the finish window");
            if (payload == null) return;
            Check(payload.driver.finishStatus == "DNF", "DNF status is reported");
            Check(payload.driver.finishPosition == 12, "DNF uses the final classification position");
            Check(payload.driver.totalTimeMs == null, "DNF has no total time");
        }

        private static void TestRaceTrackerUsesFinalGridSlot()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 15, 0, DateTimeKind.Utc);

            // The field is still being placed after the session turns green.
            RaceSessionSample sample = RaceSample(5, 0, 22, 0, 0, 30000);
            sample.LocalStartLights = 0;
            sample.LocalDriver.StartPhase = 0;
            Check(ObserveRace(tracker, ref now, sample) == null, "pre-lights green does not emit");

            sample = RaceSample(5, 0, 23, 0, 0, 30000);
            sample.LocalStartLights = 0;
            sample.LocalDriver.StartPhase = 0;
            ObserveRace(tracker, ref now, sample);

            // Late cars are inserted ahead, then the start lights go green.
            sample = RaceSample(5, 0, 24, 0, 0, 30000);
            sample.LocalStartLights = 1;
            sample.LocalDriver.StartPhase = 0;
            ObserveRace(tracker, ref now, sample);

            sample = RaceSample(5, 0, 24, 0, 0, 30000);
            sample.LocalStartLights = RaceSessionTracker.StartLightsGreen;
            sample.LocalDriver.StartPhase = RaceSessionTracker.StartPhaseGreen;
            ObserveRace(tracker, ref now, sample);

            // Positions gained after the start must not change the recorded grid slot.
            sample = RaceSample(5, 1, 20, 0, 30000, 30000);
            ObserveRace(tracker, ref now, sample);
            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(6, 3, 18, 1, 30000, 30000));

            Check(payload != null, "race emits after a shuffled start");
            if (payload == null) return;
            Check(payload.driver.startPosition == 24, "start position is the final grid slot");
            Check(payload.driver.finishPosition == 18, "finish position is still captured");
        }

        private static void TestRaceTrackerLocksGridWhenCarMoves()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 20, 0, DateTimeKind.Utc);

            RaceSessionSample sample = RaceSample(5, 0, 22, 0, 0, 30000);
            sample.LocalStartLights = 0;
            sample.LocalDriver.StartPhase = 0;
            ObserveRace(tracker, ref now, sample);

            sample = RaceSample(5, 0, 24, 0, 0, 30000);
            sample.LocalStartLights = 0;
            sample.LocalDriver.StartPhase = 0;
            sample.LocalCarSpeed = 6f;
            ObserveRace(tracker, ref now, sample);

            // Once the car is moving the start is over, even if the start lights
            // fields are unavailable and RaceRoom never reports a green phase.
            sample = RaceSample(5, 1, 20, 0, 30000, 30000);
            sample.LocalCarSpeed = 20f;
            ObserveRace(tracker, ref now, sample);
            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(6, 3, 18, 1, 30000, 30000));

            Check(payload != null, "race emits after a moving start");
            if (payload == null) return;
            Check(payload.driver.startPosition == 24, "car movement locks the final grid slot");
            Check(payload.driver.finishPosition == 18, "finish position is still captured");
        }

        private static void TestRaceTrackerWaitsForDisqualifiedPosition()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 30, 0, DateTimeKind.Utc);

            ObserveRace(tracker, ref now, RaceSample(5, 0, 10, 0, 0, 30000));
            ObserveRace(tracker, ref now, RaceSample(5, 7, 10, 0, 30000, 30000));

            // RaceRoom reports the DQ before the final classification position.
            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(5, 7, 17, 5, 0, 30000));
            Check(payload == null, "DQ waits for the final classification");

            ObserveRace(tracker, ref now, RaceSample(6, 7, 25, 5, 0, 30000));
            now = now.AddSeconds(126);
            payload = ObserveRace(tracker, ref now, RaceSample(6, 7, 25, 5, 0, 30000));

            Check(payload != null, "DQ emits after the finish window");
            if (payload == null) return;
            Check(payload.driver.finishStatus == "DQ", "DQ status is reported");
            Check(payload.driver.finishPosition == 25, "DQ uses the final classification position");
            Check(payload.driver.totalTimeMs == null, "DQ has no total time");
        }

        private static void TestRaceTrackerWaitsForLateFinisher()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 30, 0, DateTimeKind.Utc);

            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 0, 4, 0, 0, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 1, 3, 0, 30000, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 2, 3, 0, 31000, 30000)));

            // The leader has finished (checkered), the local driver is still on track.
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(6, 2, 3, 0, 31000, 30000)));
            now = now.AddSeconds(60);
            Check(ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(6, 2, 3, 0, 31000, 30000))) == null,
                "checkered does not emit while a late finisher is still on track");

            now = now.AddSeconds(10);
            RaceResultPayload payload = ObserveRace(
                tracker, ref now, TimeBasedSample(RaceSample(6, 3, 3, 1, 30000, 30000)));

            Check(payload != null, "late finisher still emits after crossing");
            if (payload == null) return;
            Check(payload.driver.finishStatus == "Finished", "late finisher keeps a finish status");
            Check(payload.driver.totalTimeMs == 91000, "late finisher keeps a total time");
        }

        private static void TestRaceTrackerOmitsTotalWhenNeverFinishes()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 20, 45, 0, DateTimeKind.Utc);

            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 0, 4, 0, 0, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(5, 1, 4, 0, 30000, 30000)));
            ObserveRace(tracker, ref now, TimeBasedSample(RaceSample(6, 1, 4, 0, 31000, 30000)));

            now = now.AddSeconds(126);
            RaceResultPayload payload = ObserveRace(
                tracker, ref now, TimeBasedSample(RaceSample(6, 1, 4, 0, 31000, 30000)));

            Check(payload != null, "unfinished driver still emits when the finish window closes");
            if (payload == null) return;
            Check(payload.driver.finishStatus == "Unknown", "unfinished driver has no finish status");
            Check(payload.driver.totalTimeMs == null, "unfinished driver has no total time");
        }

        private static void TestRaceTrackerEmitsOnceAtCheckered()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 21, 0, 0, DateTimeKind.Utc);

            ObserveRace(tracker, ref now, RaceSample(5, 0, 4, 0, 0, 30000));
            now = now.AddSeconds(1);
            ObserveRace(tracker, ref now, RaceSample(6, 0, 2, 0, 0, 30000));
            now = now.AddSeconds(126);
            RaceResultPayload payload = ObserveRace(tracker, ref now, RaceSample(6, 0, 2, 0, 0, 30000));

            Check(payload != null, "checkered emits after the grace period");
            if (payload == null) return;
            Check(payload.driver.finishStatus == "Unknown", "missing status is explicit");
            Check(payload.driver.finishPosition == 2, "checkered position is used");

            now = now.AddSeconds(1);
            Check(ObserveRace(tracker, ref now, RaceSample(6, 0, 2, 0, 0, 30000)) == null,
                "a race emits only once");

            ObserveRace(tracker, ref now, RaceSample(1, 0, 0, 0, 0, 0));
            Check(ObserveRace(tracker, ref now, RaceSample(5, 0, 3, 0, 0, 29000)) == null,
                "tracker resets after the session");
        }

        private static void TestRaceTrackerIgnoresNonRaceSessions()
        {
            var tracker = new RaceSessionTracker();
            DateTime now = new DateTime(2026, 11, 30, 22, 0, 0, DateTimeKind.Utc);

            RaceSessionSample practice = RaceSample(5, 0, 1, 0, 0, 30000);
            practice.SessionType = 0;
            Check(ObserveRace(tracker, ref now, practice) == null, "practice is ignored");

            RaceSessionSample singleRace = RaceSample(6, 3, 1, 1, 30000, 30000);
            singleRace.GameMode = 3;
            Check(ObserveRace(tracker, ref now, singleRace) == null, "offline single race is ignored");
        }

        private static void TestGameModePayload()
        {
            var payload = MakePayload("33333333-3333-3333-3333-333333333333", 48000);
            Check(payload.ToJson().Contains("\"gameMode\":\"LeaderboardChallenge\""),
                "payload includes leaderboard game mode");
        }

        private static void TestNamePayload()
        {
            var payload = MakePayload("44444444-4444-4444-4444-444444444444", 47000);
            string json = payload.ToJson();
            Check(json.Contains("\"layoutName\":\"Test Layout\""), "payload includes layout name");
            Check(json.Contains("\"carClassName\":\"Test Class\""), "payload includes car class name");
        }

        private static LapPayload MakePayload(string id, int lapTimeMs)
        {
            return new LapPayload
            {
                lapId = id,
                trackId = 1,
                layoutId = 2,
                trackName = "Test Track",
                layoutName = "Test Layout",
                carId = 3,
                carClassId = 4,
                carName = "Test Car",
                carClassName = "Test Class",
                raceRoomUserId = 1,
                playerName = "Tester",
                lapTimeMs = lapTimeMs,
                isValid = true,
                sessionType = "Qualify",
                gameMode = "LeaderboardChallenge",
                recordedAt = "2026-11-30T12:00:00.000Z"
            };
        }

        private static async Task TestRaceUploadAsync()
        {
            using (var server = new RecordingServer())
            {
                server.Start();
                string url = "http://127.0.0.1:" + server.Port.ToString();

                var uploader = new UploadQueue();
                uploader.Configure(
                    url,
                    new List<TokenProfile>
                    {
                        new TokenProfile { Id = "race", Name = "Race server", Token = "race-token" }
                    },
                    5,
                    10);
                uploader.Start();

                Check(uploader.TryEnqueue(MakeRacePayload()), "enqueue race result");
                Check(WaitUntil(() => uploader.SentCount == 1, 10000), "race delivery succeeded");

                List<RecordedRequest> requests = server.Snapshot()
                    .Where(r => r.Path == "/api/races").ToList();
                Check(requests.Count == 1, "race result posts to /api/races");
                Check(requests.Count == 1 && requests[0].Authorization == "Bearer race-token",
                    "race result uses the link token");
                Check(requests.Count == 1 && requests[0].Body.Contains("\"MultiplayerRanked\""),
                    "race result body is sent");

                uploader.Stop();
            }
        }

        private static RaceResultPayload ObserveRace(
            RaceSessionTracker tracker,
            ref DateTime now,
            RaceSessionSample sample)
        {
            return tracker.Observe(sample, now);
        }

        private static RaceSessionSample RaceSample(
            int phase,
            int completedLaps,
            int position,
            int finishStatus,
            int previousLapMs,
            int bestLapMs)
        {
            var local = new RaceDriverSample
            {
                UserId = 101,
                SlotId = 1,
                Name = "Tester",
                CarNumber = 7,
                CarId = 3,
                CarClassId = 4,
                Place = position,
                FinishStatus = finishStatus,
                CompletedLaps = completedLaps,
                BestLapMs = bestLapMs,
                StartPhase = RaceSessionTracker.StartPhaseGreen
            };

            var other = new RaceDriverSample
            {
                UserId = 202,
                SlotId = 2,
                Name = "Other driver",
                CarNumber = 8,
                CarId = 5,
                CarClassId = 4,
                Place = 1,
                FinishStatus = 1,
                CompletedLaps = completedLaps,
                BestLapMs = 29000
            };

            return new RaceSessionSample
            {
                GameMode = RaceSessionTracker.ModeMultiplayerRanked,
                SessionType = RaceSessionTracker.SessionRace,
                SessionPhase = phase,
                SessionIteration = 1,
                TrackId = 1,
                LayoutId = 2,
                TrackName = "Test Track",
                LayoutName = "Test Layout",
                NumberOfLaps = 3,
                LocalPosition = position,
                LocalFinishStatus = finishStatus,
                LocalCompletedLaps = completedLaps,
                LocalStartLights = RaceSessionTracker.StartLightsGreen,
                LocalIncidentPoints = 4,
                LocalMaxIncidentPoints = 10,
                PreviousLapTimeMs = previousLapMs,
                LocalBestLapMs = bestLapMs,
                LocalDriver = local,
                Drivers = new List<RaceDriverSample> { local, other }
            };
        }

        private static RaceResultPayload MakeRacePayload()
        {
            return new RaceResultPayload
            {
                gameMode = "MultiplayerRanked",
                trackId = 1,
                layoutId = 2,
                trackName = "Test Track",
                layoutName = "Test Layout",
                sessionLaps = 3,
                startedAt = "2026-11-30T18:00:00.000Z",
                finishedAt = "2026-11-30T18:24:12.000Z",
                fieldFingerprint = new string('a', 64),
                startFieldFingerprint = new string('b', 64),
                participantCount = 2,
                driver = new RaceDriverResult
                {
                    raceRoomUserId = 101,
                    playerName = "Tester",
                    carNumber = 7,
                    carId = 3,
                    carClassId = 4,
                    startPosition = 4,
                    finishPosition = 2,
                    finishStatus = "Finished",
                    completedLaps = 3,
                    bestLapMs = 30000,
                    totalTimeMs = 93000,
                    incidentPoints = 4,
                    maxIncidentPoints = 10
                }
            };
        }

        private static bool WaitUntil(Func<bool> condition, int timeoutMs)
        {
            int waited = 0;
            while (waited < timeoutMs)
            {
                if (condition())
                    return true;
                Thread.Sleep(20);
                waited += 20;
            }
            return condition();
        }

        private static void Check(bool condition, string name)
        {
            if (condition)
            {
                Console.WriteLine("PASS: " + name);
            }
            else
            {
                _failures++;
                Console.WriteLine("FAIL: " + name);
            }
        }

        private sealed class RecordedRequest
        {
            public string Path;
            public string Authorization;
            public string Body;
        }

        private sealed class RecordingServer : IDisposable
        {
            private readonly HttpListener _listener = new HttpListener();
            private readonly List<RecordedRequest> _requests = new List<RecordedRequest>();
            private Task _loop;

            public int Port { get; private set; }

            public void Start()
            {
                var probe = new TcpListener(IPAddress.Loopback, 0);
                probe.Start();
                Port = ((IPEndPoint)probe.LocalEndpoint).Port;
                probe.Stop();

                _listener.Prefixes.Add("http://127.0.0.1:" + Port.ToString() + "/");
                _listener.Start();
                _loop = Task.Run(() => LoopAsync());
            }

            private async Task LoopAsync()
            {
                while (_listener.IsListening)
                {
                    HttpListenerContext context;
                    try
                    {
                        context = await _listener.GetContextAsync().ConfigureAwait(false);
                    }
                    catch
                    {
                        break;
                    }

                    string body;
                    using (var reader = new StreamReader(context.Request.InputStream, Encoding.UTF8))
                        body = reader.ReadToEnd();

                    lock (_requests)
                    {
                        _requests.Add(new RecordedRequest
                        {
                            Path = context.Request.Url.AbsolutePath,
                            Authorization = context.Request.Headers["Authorization"] ?? "",
                            Body = body
                        });
                    }

                    byte[] bytes = Encoding.UTF8.GetBytes("{\"ok\":true}");
                    context.Response.StatusCode = 200;
                    context.Response.ContentType = "application/json";
                    context.Response.ContentLength64 = bytes.Length;
                    try
                    {
                        await context.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
                    }
                    catch
                    {
                        // Client may have gone away during shutdown.
                    }
                    context.Response.Close();
                }
            }

            public IList<RecordedRequest> Snapshot()
            {
                lock (_requests)
                {
                    return _requests.ToList();
                }
            }

            public void Dispose()
            {
                try { _listener.Stop(); } catch { }
                try { _listener.Close(); } catch { }
                if (_loop != null)
                {
                    try { _loop.Wait(TimeSpan.FromSeconds(2)); } catch { }
                }
            }
        }
    }
}
