using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace SimHubLapTimer.Plugin
{
    /// <summary>
    /// Settings UI. Uses only standard WPF controls so no SimHub style resources are required.
    /// PasswordBox cannot be bound directly, so the token is copied in code-behind.
    /// </summary>
    public partial class SettingsControl : UserControl
    {
        private bool _loading = true;
        private readonly DispatcherTimer _statusTimer;

        public RaceRoomLapPlugin Plugin { get; private set; }

        public SettingsControl()
        {
            InitializeComponent();

            _statusTimer = new DispatcherTimer();
            _statusTimer.Interval = TimeSpan.FromSeconds(1);
            _statusTimer.Tick += StatusTimer_Tick;
            Unloaded += SettingsControl_Unloaded;
        }

        public SettingsControl(RaceRoomLapPlugin plugin) : this()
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
            TokenPasswordBox.Password = Plugin.Settings.LinkToken ?? "";
            EnabledCheckBox.IsChecked = Plugin.Settings.Enabled;
            PreferSharedCheckBox.IsChecked = Plugin.Settings.PreferRaceRoomSharedMemory;
            DriverOverrideTextBox.Text = Plugin.Settings.DriverOverride ?? "";
            MaxQueueTextBox.Text = Plugin.Settings.MaxQueueSize.ToString();
            TimeoutTextBox.Text = Plugin.Settings.TimeoutSeconds.ToString();
            _loading = false;

            UpdateStatus();
        }

        /// <summary>Copies the UI values into settings, saves them, and reconfigures the uploader.</summary>
        private void CommitSettings()
        {
            if (_loading || Plugin == null || Plugin.Settings == null)
                return;

            Plugin.Settings.BotBaseUrl = UrlTextBox.Text.Trim();
            Plugin.Settings.LinkToken = TokenPasswordBox.Password ?? "";
            Plugin.Settings.Enabled = EnabledCheckBox.IsChecked.GetValueOrDefault();
            Plugin.Settings.PreferRaceRoomSharedMemory = PreferSharedCheckBox.IsChecked.GetValueOrDefault();
            Plugin.Settings.DriverOverride = DriverOverrideTextBox.Text.Trim();

            int maxQueue;
            if (!int.TryParse(MaxQueueTextBox.Text.Trim(), out maxQueue) || maxQueue < 1)
            {
                maxQueue = 100;
                MaxQueueTextBox.Text = maxQueue.ToString();
            }
            Plugin.Settings.MaxQueueSize = maxQueue;

            int timeout;
            if (!int.TryParse(TimeoutTextBox.Text.Trim(), out timeout) || timeout < 1)
            {
                timeout = 10;
                TimeoutTextBox.Text = timeout.ToString();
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

        private void TokenPasswordBox_PasswordChanged(object sender, RoutedEventArgs e)
        {
            CommitSettings();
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
            StatusTextBlock.Text = "Testing connection...";
            try
            {
                string result = await Plugin.TestConnectionAsync();
                StatusTextBlock.Text = result;
            }
            catch (Exception ex)
            {
                StatusTextBlock.Text = "Test error: " + ex.Message;
            }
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

            if (Plugin.Settings != null &&
                (string.IsNullOrWhiteSpace(Plugin.Settings.BotBaseUrl) || string.IsNullOrWhiteSpace(Plugin.Settings.LinkToken)))
            {
                text += " | Set the bot URL and link token to enable uploads.";
            }

            StatusTextBlock.Text = text;
        }
    }
}
