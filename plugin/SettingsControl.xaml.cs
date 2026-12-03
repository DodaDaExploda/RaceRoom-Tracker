using System;
using System.Collections.Generic;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace RaceRoomTracker.Plugin
{
    /// <summary>
    /// Settings UI. Uses only standard WPF controls so no SimHub style resources are required.
    /// Token rows are built in code: PasswordBox cannot be bound, and rows are added/removed
    /// at runtime.
    /// </summary>
    public partial class SettingsControl : UserControl
    {
        private sealed class TokenRow
        {
            public string Id;
            public TokenProfile Profile;
            public TextBox NameBox;
            public PasswordBox TokenBox;
            public Button RemoveButton;
            public TextBlock StatusText;
        }

        private bool _loading = true;
        private readonly DispatcherTimer _statusTimer;
        private readonly List<TokenRow> _rows = new List<TokenRow>();
        private string _testResult = "";
        private DateTime _testResultUntilUtc;

        public RaceRoomTrackerPlugin Plugin { get; private set; }

        public SettingsControl()
        {
            InitializeComponent();

            Version version = typeof(SettingsControl).Assembly.GetName().Version;
            VersionTextBlock.Text = "v" + (version != null ? version.ToString(3) : "unknown");

            _statusTimer = new DispatcherTimer();
            _statusTimer.Interval = TimeSpan.FromSeconds(1);
            _statusTimer.Tick += StatusTimer_Tick;
            Unloaded += SettingsControl_Unloaded;
        }

        public SettingsControl(RaceRoomTrackerPlugin plugin) : this()
        {
            Plugin = plugin;
            LoadFromSettings();
            if (Plugin != null)
                _statusTimer.Start();
        }

        private void LoadFromSettings()
        {
            if (Plugin == null || Plugin.Settings == null)
                return;

            _loading = true;
            UrlTextBox.Text = Plugin.Settings.BotBaseUrl ?? "";
            EnabledCheckBox.IsChecked = Plugin.Settings.Enabled;
            ReportRacesCheckBox.IsChecked = Plugin.Settings.ReportRaces;
            PreferSharedCheckBox.IsChecked = Plugin.Settings.PreferRaceRoomSharedMemory;
            DriverOverrideTextBox.Text = Plugin.Settings.DriverOverride ?? "";
            MaxQueueTextBox.Text = Plugin.Settings.MaxQueueSize.ToString(CultureInfo.InvariantCulture);
            TimeoutTextBox.Text = Plugin.Settings.TimeoutSeconds.ToString(CultureInfo.InvariantCulture);
            RebuildTokenRows();
            _loading = false;

            UpdateStatus();
        }

        /// <summary>Rebuilds the token rows from the current settings. Keeps token text out of XAML bindings.</summary>
        private void RebuildTokenRows()
        {
            bool wasLoading = _loading;
            _loading = true;
            try
            {
                TokensPanel.Children.Clear();
                _rows.Clear();

                if (Plugin == null || Plugin.Settings == null)
                    return;

                if (Plugin.Settings.Tokens == null)
                    Plugin.Settings.Tokens = new List<TokenProfile>();

                foreach (TokenProfile profile in Plugin.Settings.Tokens)
                {
                    if (profile == null)
                        continue;

                    var row = new TokenRow
                    {
                        Id = profile.Id ?? "",
                        Profile = profile
                    };

                    var grid = new Grid { Margin = new Thickness(0, 0, 0, 8) };
                    grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                    grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                    grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(140) });
                    grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                    grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

                    var nameBox = new TextBox
                    {
                        Text = profile.Name ?? "",
                        Margin = new Thickness(0, 0, 6, 0),
                        VerticalAlignment = VerticalAlignment.Center,
                        ToolTip = "Your name for this Discord server"
                    };
                    nameBox.LostFocus += NameBox_LostFocus;
                    Grid.SetRow(nameBox, 0);
                    Grid.SetColumn(nameBox, 0);

                    var tokenBox = new PasswordBox
                    {
                        Password = profile.Token ?? "",
                        Margin = new Thickness(0, 0, 6, 0),
                        VerticalAlignment = VerticalAlignment.Center,
                        ToolTip = "Link token from Discord /connect"
                    };
                    tokenBox.PasswordChanged += TokenBox_PasswordChanged;
                    Grid.SetRow(tokenBox, 0);
                    Grid.SetColumn(tokenBox, 1);

                    var removeButton = new Button
                    {
                        Content = "Remove",
                        Width = 66,
                        VerticalAlignment = VerticalAlignment.Center,
                        ToolTip = "Stop uploading to this server"
                    };
                    removeButton.Click += RemoveButton_Click;
                    Grid.SetRow(removeButton, 0);
                    Grid.SetColumn(removeButton, 2);

                    var statusText = new TextBlock
                    {
                        TextWrapping = TextWrapping.Wrap,
                        Margin = new Thickness(0, 2, 0, 0)
                    };
                    Grid.SetRow(statusText, 1);
                    Grid.SetColumn(statusText, 0);
                    Grid.SetColumnSpan(statusText, 3);

                    grid.Children.Add(nameBox);
                    grid.Children.Add(tokenBox);
                    grid.Children.Add(removeButton);
                    grid.Children.Add(statusText);
                    TokensPanel.Children.Add(grid);

                    row.NameBox = nameBox;
                    row.TokenBox = tokenBox;
                    row.RemoveButton = removeButton;
                    row.StatusText = statusText;
                    _rows.Add(row);
                }
            }
            finally
            {
                _loading = wasLoading;
            }
        }

        private TokenRow FindRow(object sender)
        {
            foreach (TokenRow row in _rows)
            {
                if (ReferenceEquals(row.NameBox, sender) ||
                    ReferenceEquals(row.TokenBox, sender) ||
                    ReferenceEquals(row.RemoveButton, sender))
                    return row;
            }
            return null;
        }

        /// <summary>Copies the UI values into settings, saves them, and reconfigures the uploader.</summary>
        private void CommitSettings()
        {
            if (_loading || Plugin == null || Plugin.Settings == null)
                return;

            Plugin.Settings.BotBaseUrl = UrlTextBox.Text.Trim();
            if (Plugin.Settings.Tokens == null)
                Plugin.Settings.Tokens = new List<TokenProfile>();

            Plugin.Settings.Enabled = EnabledCheckBox.IsChecked.GetValueOrDefault();
            Plugin.Settings.ReportRaces = ReportRacesCheckBox.IsChecked.GetValueOrDefault();
            Plugin.Settings.PreferRaceRoomSharedMemory = PreferSharedCheckBox.IsChecked.GetValueOrDefault();
            Plugin.Settings.DriverOverride = DriverOverrideTextBox.Text.Trim();

            int maxQueue;
            if (!int.TryParse(MaxQueueTextBox.Text.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out maxQueue) || maxQueue < 1)
            {
                maxQueue = 100;
                MaxQueueTextBox.Text = maxQueue.ToString(CultureInfo.InvariantCulture);
            }
            Plugin.Settings.MaxQueueSize = maxQueue;

            int timeout;
            if (!int.TryParse(TimeoutTextBox.Text.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out timeout) || timeout < 1)
            {
                timeout = 10;
                TimeoutTextBox.Text = timeout.ToString(CultureInfo.InvariantCulture);
            }
            Plugin.Settings.TimeoutSeconds = timeout;

            Plugin.Save();
            UpdateStatus();
        }

        private void SettingsField_LostFocus(object sender, RoutedEventArgs e)
        {
            CommitSettings();
        }

        private void SettingsField_Click(object sender, RoutedEventArgs e)
        {
            CommitSettings();
        }

        private void NameBox_LostFocus(object sender, RoutedEventArgs e)
        {
            if (_loading)
                return;

            TokenRow row = FindRow(sender);
            if (row == null)
                return;

            row.Profile.Name = ((TextBox)sender).Text.Trim();
            CommitSettings();
        }

        private void TokenBox_PasswordChanged(object sender, RoutedEventArgs e)
        {
            if (_loading)
                return;

            TokenRow row = FindRow(sender);
            if (row == null)
                return;

            row.Profile.Token = ((PasswordBox)sender).Password ?? "";
            CommitSettings();
        }

        private void AddTokenButton_Click(object sender, RoutedEventArgs e)
        {
            if (Plugin == null || Plugin.Settings == null)
                return;

            if (Plugin.Settings.Tokens == null)
                Plugin.Settings.Tokens = new List<TokenProfile>();

            var profile = new TokenProfile
            {
                Id = Guid.NewGuid().ToString("N"),
                Name = "Server " + (Plugin.Settings.Tokens.Count + 1).ToString(CultureInfo.InvariantCulture),
                Token = ""
            };
            Plugin.Settings.Tokens.Add(profile);

            CommitSettings();
            RebuildTokenRows();
            UpdateStatus();

            if (_rows.Count > 0)
                _rows[_rows.Count - 1].NameBox.Focus();
        }

        private void RemoveButton_Click(object sender, RoutedEventArgs e)
        {
            if (_loading || Plugin == null || Plugin.Settings == null)
                return;

            TokenRow row = FindRow(sender);
            if (row == null)
                return;

            Plugin.Settings.Tokens.Remove(row.Profile);
            CommitSettings();
            RebuildTokenRows();
            UpdateStatus();
        }

        private void SaveButton_Click(object sender, RoutedEventArgs e)
        {
            CommitSettings();
        }

        private async void TestButton_Click(object sender, RoutedEventArgs e)
        {
            if (Plugin == null)
                return;

            CommitSettings();
            _testResult = "Testing all servers...";
            _testResultUntilUtc = DateTime.UtcNow.AddMinutes(1);
            StatusTextBlock.Text = _testResult;
            try
            {
                _testResult = await Plugin.TestConnectionAsync();
            }
            catch (Exception ex)
            {
                _testResult = "Test error: " + ex.Message;
            }
            _testResultUntilUtc = DateTime.UtcNow.AddMinutes(1);
            StatusTextBlock.Text = _testResult;
        }

        private void StatusTimer_Tick(object sender, EventArgs e)
        {
            UpdateStatus();
        }

        private void SettingsControl_Unloaded(object sender, RoutedEventArgs e)
        {
            _statusTimer.Stop();
        }

        private void UpdateStatus()
        {
            if (StatusTextBlock == null)
                return;

            if (Plugin == null)
            {
                StatusTextBlock.Text = "Plugin instance unavailable.";
                return;
            }

            string text = Plugin.Uploader == null
                ? "Uploader not started."
                : Plugin.Uploader.GetStatusSummary();

            if (Plugin.Settings != null && string.IsNullOrWhiteSpace(Plugin.Settings.BotBaseUrl))
                text += " | Set the bot URL to enable uploads.";
            else if (Plugin.Uploader != null && Plugin.Uploader.TargetCount == 0)
                text += " | Add at least one link token to enable uploads.";

            if (!string.IsNullOrEmpty(_testResult) && DateTime.UtcNow < _testResultUntilUtc)
                text += " | Test: " + _testResult;

            StatusTextBlock.Text = text;

            IList<TokenUploadStatus> statuses = Plugin.Uploader == null
                ? new List<TokenUploadStatus>()
                : Plugin.Uploader.GetTargetStatuses();

            foreach (TokenRow row in _rows)
            {
                string rowText = "No token entered";
                foreach (TokenUploadStatus status in statuses)
                {
                    if (!string.Equals(status.Id, row.Id, StringComparison.Ordinal))
                        continue;

                    rowText = status.Status + " | sent " +
                              status.SentCount.ToString(CultureInfo.InvariantCulture) +
                              " / failed " + status.FailedCount.ToString(CultureInfo.InvariantCulture);
                    if (!string.IsNullOrEmpty(status.LastError))
                        rowText += " | " + status.LastError;
                    break;
                }
                row.StatusText.Text = rowText;
            }
        }
    }
}
