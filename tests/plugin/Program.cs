using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SimHubLapTimer.Plugin.Tests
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
            await TestTwoTokensAndRemovalAsync().ConfigureAwait(false);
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

                var uploader = new LapUploader();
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
            Check(!GameModeFilter.IsAllowed(5), "Multiplayer is excluded");
            Check(!GameModeFilter.IsAllowed(7), "TryBeforeYouBuy is excluded");
            Check(!GameModeFilter.IsAllowed(-1), "Unavailable is excluded");
            Check(GameModeFilter.Name(1) == "LeaderboardChallenge", "game mode name is readable");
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
