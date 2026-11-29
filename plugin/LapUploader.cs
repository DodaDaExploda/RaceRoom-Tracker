using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SimHubLapTimer.Plugin
{
    /// <summary>
    /// Background uploader. DataUpdate only ever calls TryEnqueue; all HTTP work and retries
    /// happen on a dedicated task so the SimHub update thread is never blocked.
    /// </summary>
    public sealed class LapUploader
    {
        // Initial attempt + three retries. Delay before retry n is 250/500/1000 ms.
        private const int MaxAttempts = 4;
        private static readonly int[] RetryDelaysMs = { 250, 500, 1000 };

        private readonly ConcurrentQueue<LapPayload> _queue = new ConcurrentQueue<LapPayload>();
        private readonly object _configLock = new object();
        private readonly object _statusLock = new object();
        private readonly object _clientLock = new object();

        private CancellationTokenSource _cts;
        private Task _worker;
        private HttpClient _httpClient;
        private bool _clientNeedsRefresh;

        private string _baseUrl = "";
        private string _token = "";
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

        public long SentCount
        {
            get { return Interlocked.Read(ref _sentCount); }
        }

        public long FailedCount
        {
            get { return Interlocked.Read(ref _failedCount); }
        }

        public int QueuedCount
        {
            get { return _queue.Count; }
        }

        /// <summary>Updates connection settings without restarting the worker task.</summary>
        public void Configure(string baseUrl, string token, int timeoutSeconds, int maxQueueSize)
        {
            bool timeoutChanged;
            bool notConfigured;
            lock (_configLock)
            {
                _baseUrl = (baseUrl ?? "").Trim().TrimEnd('/');
                _token = token ?? "";
                int timeout = timeoutSeconds < 1 ? 10 : timeoutSeconds;
                timeoutChanged = timeout != _timeoutSeconds;
                _timeoutSeconds = timeout;
                _maxQueueSize = maxQueueSize < 1 ? 100 : maxQueueSize;
                notConfigured = string.IsNullOrWhiteSpace(_baseUrl) || string.IsNullOrWhiteSpace(_token);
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

        /// <summary>GET {base}/health with the same bearer token. Used by the UI and SimHub action.</summary>
        public async Task<string> TestConnectionAsync(CancellationToken token = default(CancellationToken))
        {
            string baseUrl;
            string authToken;
            lock (_configLock)
            {
                baseUrl = _baseUrl;
                authToken = _token;
            }

            if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(authToken))
                return "Not configured: set BotBaseUrl and LinkToken first.";

            string endpoint = baseUrl + "/health";
            try
            {
                HttpClient client = GetOrCreateClient();
                using (var request = new HttpRequestMessage(HttpMethod.Get, endpoint))
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", authToken);
                    using (HttpResponseMessage response = await client.SendAsync(request, token).ConfigureAwait(false))
                    {
                        string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                        string prefix = response.IsSuccessStatusCode ? "OK" : "FAIL";
                        string text = prefix + " (HTTP " + ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture) + ")";
                        if (!string.IsNullOrWhiteSpace(body))
                            text += " - " + Truncate(body.Trim(), 120);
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

        public string GetStatusSummary()
        {
            string status = LastStatus;
            DateTime? success = LastSuccessUtc;
            string error = LastError;

            string text = "Status: " + status +
                          " | Queued: " + QueuedCount.ToString(CultureInfo.InvariantCulture) +
                          " | Sent: " + SentCount.ToString(CultureInfo.InvariantCulture) +
                          " | Failed: " + FailedCount.ToString(CultureInfo.InvariantCulture);

            if (success.HasValue)
                text += " | Last success (UTC): " + success.Value.ToString("u", CultureInfo.InvariantCulture);

            if (!string.IsNullOrEmpty(error))
                text += " | Last error: " + Truncate(error, 120);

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
                    bool sent;
                    try
                    {
                        sent = await SendWithRetryAsync(payload, token).ConfigureAwait(false);
                    }
                    catch (Exception ex)
                    {
                        sent = false;
                        SetLastError(ex.Message);
                    }

                    if (sent)
                    {
                        Interlocked.Increment(ref _sentCount);
                        lock (_statusLock)
                        {
                            _lastSuccessUtc = DateTime.UtcNow;
                            _lastError = "";
                        }
                        SetStatus("OK");
                        SimHub.Logging.Current.Info(
                            "SimHub Lap Timer uploaded lap " + payload.lapId +
                            " (" + payload.lapTimeMs.ToString(CultureInfo.InvariantCulture) + " ms)");
                    }
                    else
                    {
                        Interlocked.Increment(ref _failedCount);
                        SimHub.Logging.Current.Error(
                            "SimHub Lap Timer upload failed for lap " + payload.lapId +
                            ": " + LastError);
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

        private async Task<bool> SendWithRetryAsync(LapPayload payload, CancellationToken token)
        {
            string baseUrl;
            string authToken;
            lock (_configLock)
            {
                baseUrl = _baseUrl;
                authToken = _token;
            }

            if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(authToken))
            {
                SetLastError("Bot URL or link token is not configured.");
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
                        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", authToken);
                        request.Content = new StringContent(json, Encoding.UTF8, "application/json");

                        using (HttpResponseMessage response = await client.SendAsync(request, token).ConfigureAwait(false))
                        {
                            if (response.IsSuccessStatusCode)
                                return true;

                            string body = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                            int statusCode = (int)response.StatusCode;
                            SetLastError("HTTP " + statusCode.ToString(CultureInfo.InvariantCulture) +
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
                    SetLastError("Lap upload was cancelled.");
                }
                catch (Exception ex)
                {
                    SetLastError(ex.Message);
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

        private static string Truncate(string value, int maxLength)
        {
            if (string.IsNullOrEmpty(value))
                return "";
            return value.Length <= maxLength ? value : value.Substring(0, maxLength) + "...";
        }
    }
}
