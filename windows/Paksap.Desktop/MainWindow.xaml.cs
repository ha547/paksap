using System.Threading.Tasks;
using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Reflection;
using System.Linq;
using System.Windows;
using System.Windows.Input;
using Microsoft.Web.WebView2.Core;

namespace Paksap.Desktop;

public partial class MainWindow : Window
{
    private readonly string settingsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "PAKSAP", "desktop-settings.json");

    private const string OfficialOrigin = "https://paksap.com";
    // Keep the old origin available only to recover an existing local vault.
    private const string LegacyStorageOrigin = "https://paksap-production.up.railway.app";
    private string activeOrigin = OfficialOrigin;
    private bool hasLegacyStorage;
    private bool IsActiveOrigin(Uri uri) => uri.Scheme == "https" && uri.IsDefaultPort &&
        string.IsNullOrEmpty(uri.UserInfo) && uri.GetLeftPart(UriPartial.Authority) == activeOrigin;
    private static string ReleaseCode => typeof(MainWindow).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .FirstOrDefault(x => x.Key == "PaksapReleaseCode")?.Value ?? "1";
    private string? ongoingCall, exitAfterCallId;
    private bool compactCall;
    private Rect previousBounds;
    private WindowState previousState;
    private Window? reelsWindow;
    public MainWindow()
    {
        InitializeComponent();
        Loaded += MainWindow_Loaded;
        StateChanged += (_, _) => { if (WindowState == WindowState.Minimized && ongoingCall != null && !compactCall) Dispatcher.BeginInvoke(new Action(EnterCompactCall)); };
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        try
        {
            if (File.Exists(settingsPath))
            {
                using var stream = File.OpenRead(settingsPath);
                var settings = await JsonSerializer.DeserializeAsync<DesktopSettings>(stream);
                if (settings?.ServerUrl?.TrimEnd('/') == LegacyStorageOrigin)
                    activeOrigin = LegacyStorageOrigin;
                hasLegacyStorage = activeOrigin == LegacyStorageOrigin || settings?.HasLegacyStorage == true;
            }
            await Browser.EnsureCoreWebView2Async();
            Browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            Browser.CoreWebView2.Settings.IsStatusBarEnabled = false;
            Browser.CoreWebView2.Settings.UserAgent += " PAKSAPDesktop/" + ReleaseCode;
            Browser.CoreWebView2.PermissionRequested += CoreWebView2_PermissionRequested;
            await Browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                "if(window.top===window && (location.origin==='"+OfficialOrigin+"' || location.origin==='"+LegacyStorageOrigin+"')) {" +
                "window.PaksapReels={open:()=>{window.chrome.webview.postMessage({type:'paksap:reels'});return true;},discover:(theme)=>{window.chrome.webview.postMessage({type:'paksap:reels-discover',theme:theme==='light'?'light':'dark'});return true;}};" +
                "window.PaksapNavigation={uninstallApp:()=>window.chrome.webview.postMessage({type:'paksap:uninstall'}),openOfficialUpdate:()=>window.chrome.webview.postMessage({type:'paksap:official-update'}),switchOfficialOrigin:()=>window.chrome.webview.postMessage({type:'paksap:official-origin'}),canRecoverPreviousData:()=>location.origin==='"+OfficialOrigin+"'&&"+(hasLegacyStorage?"true":"false")+",recoverPreviousData:()=>window.chrome.webview.postMessage({type:'paksap:recover-origin'}),switchDomain:(legacy)=>window.chrome.webview.postMessage({type:legacy===true?'paksap:recover-origin':'paksap:official-origin'})};}");
            Browser.CoreWebView2.WebMessageReceived += (_, args) =>
            {
                try
                {
                    if (!Uri.TryCreate(args.Source, UriKind.Absolute, out var source) ||
                        !IsActiveOrigin(source) ||
                        (source.AbsolutePath != "/" && source.AbsolutePath != "/index.html")) return;
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    var message = doc.RootElement;
                    var type = message.GetProperty("type").GetString();
                    if (type == "paksap:ongoing-call")
                    {
                        var id = message.GetProperty("id").GetString();
                        if (string.IsNullOrEmpty(id) || id.Length > 128) return;
                        if (message.GetProperty("active").GetBoolean()) {
                            if (ongoingCall != id) exitAfterCallId = null;
                            ongoingCall = id;
                        } else if (ongoingCall == id) {
                            bool exit = exitAfterCallId == id;
                            ongoingCall = null; exitAfterCallId = null;
                            if (compactCall) RestoreCallWindow();
                            if (exit) Dispatcher.BeginInvoke(new Action(() => { if (ongoingCall == null) Close(); }));
                        }
                    }
                    else if (type == "paksap:exit-after-call" && ongoingCall != null && message.GetProperty("id").GetString() == ongoingCall)
                        exitAfterCallId = ongoingCall;
                    else if (type == "paksap:uninstall") OpenPortableRemoval();
                    else if (type == "paksap:official-update") OpenOfficialDownloads();
                    else if (type == "paksap:official-origin") SwitchOfficialOrigin();
                    else if (type == "paksap:recover-origin") RecoverPreviousData();
                    else if (type == "paksap:reels") _ = OpenReelsAsync();
                    else if (type == "paksap:reels-discover") _ = OpenReelsAsync(true, message.TryGetProperty("theme", out var theme) && theme.GetString() == "light");
                    else if (type == "paksap:background-call" && ongoingCall != null) { KeepCallInBackground(); }
                    else if (type == "paksap:float-call" && ongoingCall != null) ToggleCompactCall();
                }
                catch { /* Ignore other or invalid web messages. */ }
            };
            Browser.CoreWebView2.NavigationStarting += (_, args) => {
                if (args.Uri == "mailto:infopaksap@gmail.com")
                {
                    args.Cancel = true;
                    if (args.IsUserInitiated && Uri.TryCreate(Browser.CoreWebView2.Source, UriKind.Absolute, out var source) && IsActiveOrigin(source))
                    {
                        try { Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true }); }
                        catch { MessageBox.Show(this, "No email app available. Copy the support email instead."); }
                    }
                    return;
                }
                // Never reload or change origin while a live call is running.
                if (ongoingCall != null) { args.Cancel = true; return; }
                if (args.Uri.StartsWith("blob:"+activeOrigin+"/", StringComparison.Ordinal)) return;
                if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) || !IsActiveOrigin(uri)) args.Cancel = true;
            };
            Browser.CoreWebView2.NewWindowRequested += (_, args) => {
                // Google consent must occur in the user's normal, trusted browser.
                // Only explicitly clicked Drive and Google Maps links are routed here.
                if (args.IsUserInitiated && (args.Uri == OfficialOrigin+"/downloads.html#windows" || args.Uri == "https://drive.google.com/drive/my-drive" || (Uri.TryCreate(args.Uri, UriKind.Absolute, out var mapUri) && mapUri.Scheme == "https" && mapUri.Host == "www.google.com" && mapUri.AbsolutePath.StartsWith("/maps/", StringComparison.Ordinal))))
                {
                    args.Handled = true;
                    try { Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true }); }
                    catch { MessageBox.Show(this, "Open this Google link in your normal browser."); }
                }
            };
            NavigateToServer(activeOrigin);
        }
        catch (Exception)
        {
            MessageBox.Show(this, "Could not initialize PAKSAP. Please reopen the app.", "PAKSAP", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private async Task OpenReelsAsync(bool discovery = false, bool light = false)
    {
        if (reelsWindow != null) { reelsWindow.Activate(); return; }
        var viewer = new Microsoft.Web.WebView2.Wpf.WebView2();
        var close = new System.Windows.Controls.Button { Content = "Back to Paksap", Height = 40,
            Background = new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(light ? "#F0F5FB" : "#192B42")),
            Foreground = new System.Windows.Media.SolidColorBrush((System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(light ? "#18549F" : "#89BFFF")) };
        var layout = new System.Windows.Controls.DockPanel();
        System.Windows.Controls.DockPanel.SetDock(close, System.Windows.Controls.Dock.Top);
        layout.Children.Add(close); layout.Children.Add(viewer);
        var shown = new Window { Owner = this, Title = "Reels", WindowState = WindowState.Maximized, WindowStyle = WindowStyle.None, Content = layout };
        reelsWindow = shown;
        void ReturnToPaksap() { if (reelsWindow == shown) shown.Close(); }
        close.Click += (_, _) => ReturnToPaksap();
        void ReelsBack(object sender, KeyEventArgs e)
        {
            if (e.Key == Key.Escape || e.Key == Key.BrowserBack || (e.Key == Key.System && e.SystemKey == Key.Left && Keyboard.Modifiers.HasFlag(ModifierKeys.Alt)))
            { e.Handled = true; ReturnToPaksap(); }
        }
        shown.PreviewKeyDown += ReelsBack;
        viewer.PreviewKeyDown += ReelsBack;
        shown.Closed += (_, _) => {
            reelsWindow = null; viewer.Dispose();
            try { if (Browser.CoreWebView2 != null && Uri.TryCreate(Browser.CoreWebView2.Source, UriKind.Absolute, out var src) &&
                IsActiveOrigin(src))
                _ = Browser.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('paksap:reels-closed'))"); } catch {}
        };
        shown.Show();
        try
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PAKSAP", "reels-browser");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (reelsWindow != shown) return;
            await viewer.EnsureCoreWebView2Async(environment);
            if (reelsWindow != shown) return;
            var core = viewer.CoreWebView2;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            bool IsYouTubePage(Uri uri) => uri.Scheme == "https" && uri.IsDefaultPort && string.IsNullOrEmpty(uri.UserInfo) &&
                (uri.Host == "youtube.com" || uri.Host == "www.youtube.com" || uri.Host == "m.youtube.com");
            bool AllowedReelsPage(Uri uri)
            {
                if (uri.Scheme != "https" || !uri.IsDefaultPort || !string.IsNullOrEmpty(uri.UserInfo)) return false;
                if (discovery) return uri.GetLeftPart(UriPartial.Authority) == OfficialOrigin && uri.AbsolutePath == "/youtube-player.html";
                if (uri.Host == "consent.youtube.com" || uri.Host == "consent.google.com") return true;
                return IsYouTubePage(uri) && (uri.AbsolutePath == "/shorts" || uri.AbsolutePath.StartsWith("/shorts/", StringComparison.Ordinal));
            }
            core.NavigationStarting += (_, e) => {
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri)) { e.Cancel = true; return; }
                if (AllowedReelsPage(uri)) return;
                e.Cancel = true;
                if (!discovery && IsYouTubePage(uri)) Dispatcher.BeginInvoke(new Action(ReturnToPaksap));
            };
            // Also observe same-document history, redirects and new-window
            // Home links. Hide the departing page before closing the viewer.
            void ReturnIfOutsideShorts(string value)
            {
                if (!discovery && reelsWindow == shown && Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
                    IsYouTubePage(uri) && !AllowedReelsPage(uri))
                {
                    viewer.Visibility = Visibility.Hidden;
                    Dispatcher.BeginInvoke(new Action(ReturnToPaksap));
                }
            }
            core.SourceChanged += (_, _) => ReturnIfOutsideShorts(core.Source);
            core.HistoryChanged += (_, _) => ReturnIfOutsideShorts(core.Source);
            core.NavigationCompleted += (_, _) => ReturnIfOutsideShorts(core.Source);
            core.NewWindowRequested += (_, e) => { e.Handled = true; ReturnIfOutsideShorts(e.Uri); };
            if (discovery) core.Navigate(OfficialOrigin+"/youtube-player.html?theme=" + (light ? "light" : "dark"));
            else core.Navigate("https://www.youtube.com/shorts");
        }
        catch { if (reelsWindow == shown) { shown.Close(); MessageBox.Show(this, "Reels could not load. Please try again."); } }
    }

    private void RecoverPreviousData()
    {
        if (!hasLegacyStorage || activeOrigin != OfficialOrigin || ongoingCall != null) return;
        var choice = MessageBox.Show(this,
            "Open your previous local vault to create an encrypted backup. Data at paksap.com is kept separately.",
            "Recover previous local data", MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (choice != MessageBoxResult.Yes) return;
        activeOrigin = LegacyStorageOrigin;
        SaveSettings(activeOrigin);
        NavigateToServer(activeOrigin);
    }

    private void SwitchOfficialOrigin()
    {
        if (activeOrigin == OfficialOrigin || ongoingCall != null) return;
        // Only the in-app update control invokes this after its workspace guard.
        var choice = MessageBox.Show(this,
            "Have you saved and verified your encrypted backup? Previous local data remains on this PC, but must be restored at paksap.com.",
            "Switch to paksap.com", MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (choice != MessageBoxResult.Yes) return;
        activeOrigin = OfficialOrigin;
        SaveSettings(activeOrigin);
        NavigateToServer(activeOrigin);
    }

    private void OpenPortableRemoval()
    {
        if (ongoingCall != null) { MessageBox.Show(this, "End your active call before removing PAKSAP."); return; }
        if (File.Exists(Path.Combine(AppContext.BaseDirectory, "unins000.exe")))
        {
            try { Process.Start(new ProcessStartInfo("ms-settings:appsfeatures") { UseShellExecute = true }); }
            catch { MessageBox.Show(this, "Open Windows Settings, then Apps, then Installed apps. Find PAKSAP and choose Uninstall."); }
            return;
        }
        if (MessageBox.Show(this, "PAKSAP is distributed as a portable ZIP. Close it and remove the extracted application files in File Explorer. Local data may be lost. Other devices and your account are unaffected. Open the application location and close PAKSAP?", "Uninstall from this device", MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
        var executable = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(executable)) return;
        try {
            Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{executable}\"") { UseShellExecute = true });
            Close();
        }
        catch { MessageBox.Show(this, "Close PAKSAP and remove its extracted application files using File Explorer."); }
    }

    private void OpenOfficialDownloads()
    {
        if (ongoingCall != null) return;
        Process.Start(new ProcessStartInfo(OfficialOrigin+"/downloads.html#windows") { UseShellExecute = true });
    }

    private void NavigateToServer(string serverUrl)
    {
        if (Browser.CoreWebView2 is null) return;
        Browser.CoreWebView2.Navigate(serverUrl);
    }

    private void CoreWebView2_PermissionRequested(object? sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        // Grant only supported requested permissions to the explicitly connected origin.
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var origin) ||
            !Uri.TryCreate(Browser.CoreWebView2.Source, UriKind.Absolute, out var current) ||
            !IsActiveOrigin(origin) || !IsActiveOrigin(current))
        { e.State = CoreWebView2PermissionState.Deny; return; }
        var purpose = e.PermissionKind switch
        {
            CoreWebView2PermissionKind.Camera => "use your camera for video calls or QR scans",
            CoreWebView2PermissionKind.Microphone => "use your microphone for calls and voice notes",
            CoreWebView2PermissionKind.Geolocation => "share your location when you explicitly enable location sharing",
            CoreWebView2PermissionKind.Notifications => "show incoming message and call notifications",
            // PersistentStorage (13) was introduced in WebView2 after some SDK releases.
            // The explicit numeric value is stable; old runtimes never emit it.
            (CoreWebView2PermissionKind)13 => "retain PAKSAP's encrypted local storage",
            _ => null
        };
        if (purpose is null)
        {
            e.State = CoreWebView2PermissionState.Deny;
            return;
        }
        var choice = MessageBox.Show(this, $"Allow PAKSAP to {purpose}?",
            "PAKSAP permission", MessageBoxButton.YesNo, MessageBoxImage.Question);
        e.State = choice == MessageBoxResult.Yes ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
    }

    private void SaveSettings(string serverUrl)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!);
        File.WriteAllText(settingsPath, JsonSerializer.Serialize(new DesktopSettings(serverUrl,hasLegacyStorage)));
    }

    private void KeepCallInBackground()
    {
        if (!compactCall) EnterCompactCall();
        else { WindowState = WindowState.Normal; Topmost = true; }
    }
    private void ToggleCompactCall()
    {
        if (compactCall) { RestoreCallWindow(); return; }
        EnterCompactCall();
    }
    private void EnterCompactCall()
    {
        if (ongoingCall == null || compactCall) return;
        previousState = WindowState;
        previousBounds = WindowState == WindowState.Normal ? new Rect(Left, Top, ActualWidth, ActualHeight) : RestoreBounds;
        compactCall = true;
        WindowState = WindowState.Normal; MinWidth = 300; MinHeight = 245;
        Width = 396; Height = 296;
        var work = SystemParameters.WorkArea;
        Left = Math.Max(work.Left, work.Right - Width - 12); Top = Math.Max(work.Top, work.Bottom - Height - 12);
        RestoreCallButton.Visibility = Visibility.Visible; Topmost = true;
        SetCallPipPresentation(true);
    }
    private void RestoreCallWindow()
    {
        if (!compactCall) return;
        compactCall = false; Topmost = false; WindowState = WindowState.Normal;
        SetCallPipPresentation(false);
        MinWidth = 820; MinHeight = 560;
        Width = Math.Max(820, previousBounds.Width); Height = Math.Max(560, previousBounds.Height);
        if (!previousBounds.IsEmpty) { Left = previousBounds.Left; Top = previousBounds.Top; }
        RestoreCallButton.Visibility = Visibility.Collapsed;
        WindowState = previousState == WindowState.Minimized ? WindowState.Normal : previousState;
    }
    private void SetCallPipPresentation(bool compact)
    {
        if (Browser.CoreWebView2 == null) return;
        _ = Browser.CoreWebView2.ExecuteScriptAsync("document.documentElement.dataset.paksapNativePip='" +
            (compact ? "true" : "false") + "';window.dispatchEvent(new Event('paksap:pip-change'));");
    }
    private void RestoreCall_Click(object sender, RoutedEventArgs e) => RestoreCallWindow();
    private async Task AskToCloseCallAsync(string id)
    {
        // Wait until this Closing event is cancelled before touching the window.
        await Task.Yield();
        if (ongoingCall != id) return;
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        KeepCallInBackground();
        Activate();
        var core = Browser.CoreWebView2;
        if (core == null || !Uri.TryCreate(core.Source, UriKind.Absolute, out var origin) || !IsActiveOrigin(origin)) return;
        try {
            var handled = await core.ExecuteScriptAsync(
                "!window.dispatchEvent(new CustomEvent('paksap:request-call-exit',{cancelable:true,detail:" +
                JsonSerializer.Serialize(id) + "}))");
            if (handled == "true" || ongoingCall != id) return;
        } catch { if (ongoingCall != id) return; }
        // Older cached web clients have no custom exit dialog.
        var choice = MessageBox.Show(this,
            "A call is in progress. Keep it in the background?\n\nYes — Keep the call running\nNo — End the call and exit\nCancel — Stay here",
            "PAKSAP", MessageBoxButton.YesNoCancel, MessageBoxImage.Question, MessageBoxResult.Cancel);
        if (ongoingCall != id) return;
        if (choice == MessageBoxResult.Yes) {
            KeepCallInBackground();
        } else if (choice == MessageBoxResult.No) {
            exitAfterCallId = id;
            try { await core.ExecuteScriptAsync("window.dispatchEvent(new Event('paksap:call-end'))"); }
            catch { exitAfterCallId = null; }
        }
    }

    private void Window_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (ongoingCall != null) {
            e.Cancel = true;
            _ = AskToCloseCallAsync(ongoingCall);
            return;
        }
        SaveSettings(activeOrigin);
    }

    private sealed record DesktopSettings(string ServerUrl, bool HasLegacyStorage = false);
}
