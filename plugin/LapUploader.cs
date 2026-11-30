using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SimHubLapTimer.Plugin
{
    /// <summary>Per-server counters shown in the settings UI.</summary>
    public sealed class TokenUploadStatus
    {
        public string Id { get; set; }
        public string Name { get; set; }
        public string Status { get; set; }
        public long SentCount { get; set; }
        public long FailedCount { get; set; }
        public DateTime? LastSuccessUtc { get; set; }
        public string LastError { get; set; }
    }

    /// <summary>
    /// Background uploader. DataUpdate only ever calls TryEnqueue; all HTTP work and retries
    /// happen on a dedicated task so the SimHub update thread is never blocked.
    /// One queued lap is POSTed once per configured link token, sequentially, never batched.
    /// </summary>
    public sealed class LapUploader
    {
        // Initial attempt + three retries. Delay before retry n is 250/500/1000 ms.
        private const int MaxAttempts = 4;
        private static readonly int[] RetryDelaysMs = { 250, 500, 1000 };
        private const int MaxStatusRows = 8;

        private sealed class Target
        {
            public string Id = "";
            public string Name = "";
            public string Token = "";
            public string Status = "Ready";
            public string LastError = "";
            public DateTime? LastSuccessUtc;
            public long SentCount;
            public long FailedCount;
        }

        private readonly ConcurrentQueue<LapPayload> _queue = new ConcurrentQueue<LapPayload>();
        private readonly object _configLock = new object();
        private readonly object _statusLock = new object();
        private readonly object _clientLock = new object();

        private CancellationTokenSource _cts;
        private Task _worker;
        private HttpClient _httpClient;
        private bool _clientNeedsRefresh;

        private string _baseUrl = "";
        private List<Target> _targets = new List<Target>();
        private int _timeoutSeconds = 10;
        private int _maxQueueSize = 100;
        private int _queueFullLogCounter;

        private string _lastStatus = "Idle";
        private DateTime? _lastSuccessUtc;
        private string _lastError = "";
        private long _sentCount;
        private long _failedCount;

        public string LastStatus
        {
            get { lock (_statusLock) { return _lastStatus; } }
        }

        public DateTime? LastSuccessUtc
        {
            get { lock (_statusLock) { return _lastSuccessUtc; } }
        }

        public string LastError
        {
            get { lock (_statusLock) { return _lastError; } }
        }

        /// <summary>Total successful deliveries (one per server, per lap).</summary>
        public long SentCount
        {
            get { return Interlocked.Read(ref _sentCount); }
        }

        /// <summary>Total failed deliveries (one per server, per lap).</summary>
        public long FailedCount
        {
            get { return Interlocked.Read(ref _failedCount); }
        }

        public int QueuedCount
        {
            get { return _queue.Count; }
        }

        /// <summary>Number of tokens with a non-empty value.</summary>
        public int TargetCount
        {
            get { lock (_configLock) { return _targets.Count; } }
        }

        /// <summary>
        /// Updates connection settings without restarting the worker task. Existing per-server
        /// counters are preserved when the token id is unchanged, so renaming a server does not
        /// reset its statistics.
        /// </summary>
        public void Configure(string baseUrl, IList<TokenProfile> profiles, int timeoutSeconds, int maxQueueSize)
        {
            bool timeoutChanged;
            bool notConfigured;
            lock (_configLock)
            {
                _baseUrl = (baseUrl ?? "").Trim().TrimEnd('/');
                int timeout = timeoutSeconds < 1 ? 10 : timeoutSeconds;
                timeoutChanged = timeout != _timeoutSeconds;
                _timeoutSeconds = timeout;
                _maxQueueSize = maxQueueSize < 1 ? 100 : maxQueueSize;

                List<Target> previous = _targets;
                var next = new List<Target>();
                if (profiles != null)
                {
                    foreach (TokenProfile profile in profiles)
                    {
                        if (profile == null)
                            continue;

                        string token = (profile.Token ?? "").Trim();
                        if (string.IsNullOrWhiteSpace(token))
                            continue;

                        string id = (profile.Id ?? "").Trim();
                        string name = string.IsNullOrWhiteSpace(profile.Name)
                            ? "Server"
                            : profile.Name.Trim();

                        Target target = null;
                        if (id.Length > 0)
                        {
                            for (int i = 0; i < previous.Count; i++)
                            {
                                if (string.Equals(previous[i].Id, id, StringComparison.Ordinal))
                                {
                                    target = previous[i];
                                    break;
                                }
                            }
                        }

                        if (target == null)
                        {
                            for (int i = 0; i < previous.Count; i++)
                            {
                                if (string.Equals(previous[i].Token, token, StringComparison.Ordinal) &&
                                    string.Equals(previous[i].Name, name, StringComparison.Ordinal))
                                {
                                    target = previous[i];
                                    break;
                                }
                            }
                        }

                        if (target == null)
                        {
                            target = new Target
                            {
                                Id = id.Length > 0 ? id : Guid.NewGuid().ToString("N"),
                                Status = "Ready"
                            };
                        }

                        target.Name = name;
                        target.Token = token;
                        next.Add(target);
                    }
                }

                _targets = next;
                notConfigured = string.IsNullOrWhiteSpace(_baseUrl) || _targets.Count == 0;
            }

            if (timeoutChanged)
            {
                lock (_clientLock)
                {
                    _clientNeedsRefresh = true;
                }
            }

            SetStatus(notConfigured ? "Not configured" : "Ready");
        }

        public void Start()
        {
            lock (_statusLock)
            {
                if (_worker != null && !_worker.IsCompleted)
                    return;
            }

            var cts = new CancellationTokenSource();
            lock (_statusLock)
            {
                _cts = cts;
                _worker = Task.Run(() => WorkerLoopAsync(cts.Token));
            }
        }

        public void Stop()
        {
            CancellationTokenSource cts;
            Task worker;
            HttpClient client;

            lock (_statusLock)
            {
                cts = _cts;
                worker = _worker;
                _cts = null;
                _worker = null;
            }

            if (cts != null)
            {
                try { cts.Cancel(); } catch (ObjectDisposedException) { }
            }

            if (worker != null)
            {
                try { worker.Wait(TimeSpan.FromSeconds(2)); }
                catch (Exception) { /* End() must not throw */ }
            }

            lock (_clientLock)
            {
                client = _httpClient;
                _httpClient = null;
            }

            if (client != null)
            {
                try { client.Dispose(); } catch (Exception) { }
            }

            if (cts != null)
            {
                try { cts.Dispose(); } catch (Exception) { }
            }

            SetStatus("Stopped");
        }

        /// <summary>Called from DataUpdate. Never performs I/O and never throws.</summary>
        public bool TryEnqueue(LapPayload payload)
        {
            if (payload == null)
                return false;

            int max;
            lock (_configLock)
            {
                max = _maxQueueSize;
            }

            if (_queue.Count >= max)
            {
                int drops = Interlocked.Increment(ref _queueFullLogCounter);
                if (drops == 1 || drops % 25 == 0)
                {
                    try
                    {
                        SimHub.Logging.Current.Warn("Lap upload queue is full (" + max +
                            " laps); dropping laps. Total dropped: " + drops);
                    }
                    catch (Exception) { }
                }
                return false;
            }

            _queue.Enqueue(payload);
            return true;
        }

        /// <summary>
        /// GET {base}/health once per configured token. The UI uses this to show which
        /// servers are reachable and which tokens are rejected.
        /// </summary>
        public async Task<string> TestConnectionAsync(CancellationToken token = default(CancellationToken))
        {
            string baseUrl;
            List<Target> targets;
            lock (_configLock)
            {
                baseUrl = _baseUrl;
                targets = new List<Target>(_targets);
            }

            if (string.IsNullOrWhiteSpace(baseUrl) || targets.Count == 0)
                return "Not configured: set the bot URL and add at least one link token.";

            var results = new List<string>();
            foreach (Target target in targets)
            {
                if (token.IsCancellationRequested)
                    return "Cancelled.";

                string result;
                try
                {
                    result = await TestOneAsync(baseUrl, target, token).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    result = "FAIL: " + ex.Message;
                }
                results.Add("[" + target.Name + "] " + result);
            }

            return string.Join(" | ", results);
        }

        /// <summary>Snapshot of per-server counters for the settings UI.</summary>
        public IList<TokenUploadStatus> GetTargetStatuses()
        {
            var result = new List<TokenUploadStatus>();
            lock (_configLock)
            {
                foreach (Target target in _targets)
                {
                    result.Add(new TokenUploadStatus
                    {
                        Id = target.Id,
                        Name = target.Name,
                        Status = target.Status,
                        SentCount = Interlocked.Read(ref target.SentCount),
                        FailedCount = Interlocked.Read(ref target.FailedCount),
                        LastSuccessUtc = target.LastSuccessUtc,
                        LastError = target.LastError
                    });
                }
            }
            return result;
        }

        public string GetStatusSummary()
        {
            string status = LastStatus;
            DateTime? success = LastSuccessUtc;
            string error = LastError;

            string text = "Status: " + status +
                          " | Servers: " + TargetCount.ToString(CultureInfo.InvariantCulture) +
                          " | Queued: " + QueuedCount.ToString(CultureInfo.InvariantCulture) +
                          " | Sent: " + SentCount.ToString(CultureInfo.InvariantCulture) +
                          " | Failed: " + FailedCount.ToString(CultureInfo.InvariantCulture);

            if (success.HasValue)
                text += " | Last success (UTC): " + success.Value.ToString("u", CultureInfo.InvariantCulture);

            if (!string.IsNullOrEmpty(error))
                text += " | Last error: " + Truncate(error, 120);

            IList<TokenUploadStatus> targets = GetTargetStatuses();
            for (int i = 0; i < targets.Count && i < MaxStatusRows; i++)
            {
                TokenUploadStatus target = targets[i];
                text += " | [" + target.Name + "] " + target.Status +
                        " " + target.SentCount.ToString(CultureInfo.InvariantCulture) + "/" +
                        target.FailedCount.ToString(CultureInfo.InvariantCulture);
                if (!string.IsNullOrEmpty(target.LastError))
                    text += " (" + Truncate(target.LastError, 60) + ")";
            }
            if (targets.Count > MaxStatusRows)
                text += " | +" + (targets.Count - MaxStatusRows).ToString(CultureInfo.InvariantCulture) + " more";

            return text;
        }

        private async Task WorkerLoopAsync(CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                LapPayload payload;
                if (_queue.TryDequeue(out payload))
                {
                    SetStatus("Sending");

                    string baseUrl;
                    List<Target> targets;
                    lock (_configLock)
                    {
                        baseUrl = _baseUrl;
                        targets = new List<Target>(_targets);
                    }

                    if (string.IsNullOrWhiteSpace(baseUrl) || targets.Count == 0)
                    {
                        string message = "Bot URL or link token is not configured.";
                        SetLastError(message);
                        Interlocked.Increment(ref _failedCount);
                        SetStatus("Failed");
                        SimHub.Logging.Current.Error(
                            "SimHub Lap Timer upload failed for lap " + payload.lapId + ": " + message);
                        continue;
                    }

                    int successes = 0;
                    foreach (Target target in targets)
                    {
                        if (token.IsCancellationRequested)
                            return;

                        bool sent;
                        try
                        {
                            sent = await SendWithRetryAsync(baseUrl, target, payload, token).ConfigureAwait(false);
                        }
                        catch (Exception ex)
                        {
                            sent = false;
                            SetTargetError(target, ex.Message);
                        }

                        if (sent)
                        {
                            successes++;
                            Interlocked.Increment(ref _sentCount);
                            Interlocked.Increment(ref target.SentCount);
                            lock (_statusLock)
                            {
                                target.Status = "OK";
                                target.LastError = "";
                                target.LastSuccessUtc = DateTime.UtcNow;
                            }
                        }
                        else
                        {
                            Interlocked.Increment(ref _failedCount);
                            Interlocked.Increment(ref target.FailedCount);
                            lock (_statusLock)
                            {
                                target.Status = "Failed";
                            }
                        }
                    }

                    if (successes == targets.Count)
                    {
                        lock (_statusLock)
                        {
                            _lastSuccessUtc = DateTime.UtcNow;
                            _lastError = "";
                        }
                        SetStatus("OK");
                        SimHub.Logging.Current.Info(
                            "SimHub Lap Timer uploaded lap " + payload.lapId + " to " +
                            targets.Count.ToString(CultureInfo.InvariantCulture) + " server(s)" +
                            " (" + payload.lapTimeMs.ToString(CultureInfo.InvariantCulture) + " ms)");
                    }
                    else if (successes > 0)
                    {
                        lock (_statusLock)
                        {
                            _lastSuccessUtc = DateTime.UtcNow;
                        }
                        SetStatus("Partial");
                        SimHub.Logging.Current.Warn(
                            "SimHub Lap Timer uploaded lap " + payload.lapId + " to " +
                            successes.ToString(CultureInfo.InvariantCulture) + " of " +
                            targets.Count.ToString(CultureInfo.InvariantCulture) + " server(s)");
                    }
                    else
                    {
                        SetStatus("Failed");
                        SimHub.Logging.Current.Error(
                            "SimHub Lap Timer upload failed for lap " + payload.lapId +
                            " on all " + targets.Count.ToString(CultureInfo.InvariantCulture) +
                            " server(s): " + LastError);
                    }
                }
                else
                {
                    try
                    {
                        await Task.Delay(100, token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        break;
                    }
                }
            }
        }

        private async Task<bool> SendWithRetryAsync(string baseUrl, Target target, LapPayload payload, CancellationToken token)
        {
            if (string.IsNullOrWhiteSpace(target.Token))
            {
                SetTargetError(target, "Link token is empty.");
                return false;
            }

            string endpoint = baseUrl + "/api/laps";
            string json = payload.ToJson();

            for (int attempt = 0; attempt < MaxAttempts; attempt++)
            {
                if (token.IsCancellationRequested)
                    return false;

                try
                {
                    HttpClient client = GetOrCreateClient();
                    using (var request = new HttpRequestMessage(HttpMethod.Post, endpoint))
                    {
                        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", target.Token);
                        request.Content = new StringContent(json, Encoding.UTF8, "application/json");

                        using (HttpResponseMessage response = await client.SendAsync(request, token).ConfigureAwait(false))
                        {
                            if (response.IsSuccessStatusCode)
                                return true;

                            string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                            int statusCode = (int)response.StatusCode;
                            SetTargetError(target, "HTTP " + statusCode.ToString(CultureInfo.InvariantCulture) +
                                                   " " + Truncate(body, 200));

                            // Retrying 4xx (other than 429) can never succeed and wastes requests.
                            if (statusCode >= 400 && statusCode < 500 && statusCode != 429)
                                return false;
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    if (token.IsCancellationRequested)
                        return false;
                    SetTargetError(target, "Lap upload was cancelled.");
                }
                catch (Exception ex)
                {
                    SetTargetError(target, ex.Message);
                }

                if (attempt < RetryDelaysMs.Length)
                {
                    try
                    {
                        await Task.Delay(RetryDelaysMs[attempt], token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        return false;
                    }
                }
            }

            return false;
        }

        private async Task<string> TestOneAsync(string baseUrl, Target target, CancellationToken token)
        {
            string endpoint = baseUrl + "/health";
            try
            {
                HttpClient client = GetOrCreateClient();
                using (var request = new HttpRequestMessage(HttpMethod.Get, endpoint))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", target.Token);
                    using (HttpResponseMessage response = await client.SendAsync(request, token).ConfigureAwait(false))
                    {
                        string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                        string prefix = response.IsSuccessStatusCode ? "OK" : "FAIL";
                        string text = prefix + " (HTTP " + ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture) + ")";
                        if (!string.IsNullOrWhiteSpace(body))
                            text += " - " + Truncate(body.Trim(), 100);
                        return text;
                    }
                }
            }
            catch (OperationCanceledException)
            {
                return "Cancelled.";
            }
            catch (Exception ex)
            {
                return "FAIL: " + ex.Message;
            }
        }

        private HttpClient GetOrCreateClient()
        {
            lock (_clientLock)
            {
                if (_httpClient == null || _clientNeedsRefresh)
                {
                    int timeout;
                    lock (_configLock)
                    {
                        timeout = _timeoutSeconds < 1 ? 10 : _timeoutSeconds;
                    }

                    HttpClient oldClient = _httpClient;
                    var created = new HttpClient();
                    created.Timeout = TimeSpan.FromSeconds(timeout);
                    _httpClient = created;
                    _clientNeedsRefresh = false;

                    if (oldClient != null)
                    {
                        try { oldClient.Dispose(); } catch (Exception) { }
                    }
                }

                return _httpClient;
            }
        }

        private void SetStatus(string status)
        {
            lock (_statusLock)
            {
                _lastStatus = status ?? "";
            }
        }

        private void SetLastError(string error)
        {
            lock (_statusLock)
            {
                _lastError = Truncate(error ?? "", 300);
            }
        }

        private void SetTargetError(Target target, string error)
        {
            string truncated = Truncate(error ?? "", 300);
            lock (_statusLock)
            {
                target.LastError = truncated;
            }
            SetLastError(truncated);
        }

        private static string Truncate(string value, int maxLength)
        {
            if (string.IsNullOrEmpty(value))
                return "";
            return value.Length <= maxLength ? value : value.Substring(0, maxLength) + "...";
        }
    }
}
