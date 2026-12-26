using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("PaperThink")]
[assembly: AssemblyDescription("PaperThink desktop writing workspace")]
[assembly: AssemblyProduct("PaperThink")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Program
{
    internal const string AppTitle = "PaperThink";
    internal static readonly int RevealWindowMessage = RegisterWindowMessage("PaperRead.Desktop.RevealWindow");
    internal static readonly string AppHome = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperThink");
    internal static readonly string LegacyHome = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperRead");

    [STAThread]
    internal static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        SetCurrentProcessExplicitAppUserModelID("PaperThink.Desktop");
        AppDomain.CurrentDomain.AssemblyResolve += ResolveWebViewAssembly;

        try
        {
            if (StartInstalledRelease()) return;
        }
        catch (Exception error)
        {
            LogFailure(error);
            MessageBox.Show(error.Message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        int port;
        var portSetting = Environment.GetEnvironmentVariable("PAPERTHINK_DESKTOP_PORT") ??
            Environment.GetEnvironmentVariable("PAPERREAD_DESKTOP_PORT");
        if (!int.TryParse(portSetting, out port) || port < 1 || port > 65535)
            port = 4318;
        string restartExecutable = null;
        // Keep the lock and window messages shared with older launchers on this port.
        using (var instance = new Mutex(false, "Local\\PaperRead.Desktop." + port))
        {
            try
            {
                if (!instance.WaitOne(0))
                {
                    RevealExistingWindow(port);
                    return;
                }
            }
            catch (AbandonedMutexException) { }

            try
            {
                var here = AppDomain.CurrentDomain.BaseDirectory;
                var install = File.Exists(Path.Combine(here, "app", "desktop", "backend.mjs"))
                    ? here : Path.Combine(AppHome, "WindowsApp");
                var loader = Path.Combine(install, "runtime", "WebView2Loader.dll");
                if (!File.Exists(loader)) throw new FileNotFoundException("找不到 PaperThink 的 Windows 程序文件，请重新运行安装脚本。", loader);
                if (LoadLibraryEx(loader, IntPtr.Zero, 0x00001100) == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
                using (var window = new ReaderWindow(install, port))
                {
                    Application.Run(window);
                    restartExecutable = window.RestartExecutable;
                }
            }
            catch (Exception error)
            {
                LogFailure(error);
                MessageBox.Show(error.Message, AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            finally { instance.ReleaseMutex(); }
        }
        if (restartExecutable != null)
        {
            try { LaunchRelease(restartExecutable); }
            catch (Exception error)
            {
                LogFailure(error);
                MessageBox.Show("更新已准备就绪。请重新打开 PaperThink。", AppTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }
    }

    private static bool StartInstalledRelease()
    {
        var here = AppDomain.CurrentDomain.BaseDirectory;
        var root = File.Exists(Path.Combine(here, "current-desktop-release.txt")) ? here :
            File.Exists(Path.Combine(here, "app", "desktop", "backend.mjs")) ? null : Path.Combine(AppHome, "WindowsApp");
        if (root == null || !File.Exists(Path.Combine(root, "current-desktop-release.txt"))) return false;
        foreach (var name in new[] { "current-desktop-release.txt", "previous-desktop-release.txt" })
        {
            var pointer = Path.Combine(root, name);
            if (!File.Exists(pointer)) continue;
            var id = File.ReadAllText(pointer).Trim();
            var executable = ReleaseExecutable(root, id);
            if (executable == null) continue;
            LaunchRelease(executable);
            return true;
        }
        throw new InvalidOperationException("找不到可启动的 PaperThink 版本。请重新运行安装程序。");
    }

    private static string ReleaseExecutable(string root, string id)
    {
        if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[a-f0-9]{32}$")) return null;
        var release = Path.Combine(root, "desktop-releases", id);
        var executable = Path.Combine(release, "PaperThink.exe");
        return File.Exists(executable) && File.Exists(Path.Combine(release, "app", "desktop", "backend.mjs")) &&
            File.Exists(Path.Combine(release, "runtime", "node.exe")) && File.Exists(Path.Combine(release, "runtime", "WebView2Loader.dll"))
            ? executable : null;
    }

    internal static string PendingRelease(string install)
    {
        var current = new DirectoryInfo(install);
        var releases = current.Parent;
        if (releases == null || releases.Name != "desktop-releases" || releases.Parent == null) return null;
        var root = releases.Parent.FullName;
        var active = Path.Combine(root, "current-desktop-release.txt");
        if (!File.Exists(active)) return null;
        var id = File.ReadAllText(active).Trim();
        return id == current.Name ? null : ReleaseExecutable(root, id);
    }

    private static void LaunchRelease(string executable)
    {
        Process.Start(new ProcessStartInfo(executable) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(executable) });
    }

    internal static string ReaderWindowProperty(int port)
    {
        return "PaperRead.Desktop.Reader." + port;
    }

    private static void RevealExistingWindow(int port)
    {
        var property = ReaderWindowProperty(port);
        EnumWindows(delegate(IntPtr window, IntPtr unused)
        {
            if (GetProp(window, property) == IntPtr.Zero) return true;
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (owner != 0) AllowSetForegroundWindow(owner);
            PostMessage(window, RevealWindowMessage, IntPtr.Zero, IntPtr.Zero);
            return false;
        }, IntPtr.Zero);
    }

    internal static void LogFailure(Exception error)
    {
        try
        {
            Directory.CreateDirectory(AppHome);
            File.WriteAllText(Path.Combine(AppHome, "desktop-error.log"), DateTimeOffset.Now + Environment.NewLine + error);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static Assembly ResolveWebViewAssembly(object sender, ResolveEventArgs args)
    {
        var name = new AssemblyName(args.Name).Name;
        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name + ".dll"))
        using (var bytes = new MemoryStream())
        {
            if (stream == null) return null;
            stream.CopyTo(bytes);
            return Assembly.Load(bytes.ToArray());
        }
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
    private delegate bool WindowCallback(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowCallback callback, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetProp(IntPtr window, string name);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint processId);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
}

internal sealed class ReaderWindow : Form
{
    private readonly string install;
    private readonly LocalServer server;
    private readonly StartupPanel loading;
    private readonly WebView2 view;
    private readonly Rectangle launchWorkArea;
    private readonly string windowProperty;
    private readonly CancellationTokenSource stopping = new CancellationTokenSource();
    private bool closing;
    private bool mayClose;
    internal string RestartExecutable { get; private set; }

    internal ReaderWindow(string install, int port)
    {
        this.install = install;
        launchWorkArea = Screen.FromPoint(Cursor.Position).WorkingArea;
        windowProperty = Program.ReaderWindowProperty(port);
        Text = Program.AppTitle;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.Manual;
        Bounds = StartupBounds(launchWorkArea);
        WindowState = FormWindowState.Normal;
        BackColor = Color.FromArgb(247, 248, 250);

        server = new LocalServer(install, port);
        view = new WebView2 { Dock = DockStyle.Fill, Visible = false };
        loading = new StartupPanel();
        Controls.Add(view);
        Controls.Add(loading);
    }

    internal static Rectangle StartupBounds(Rectangle area)
    {
        var height = (int)Math.Round(area.Height * .90);
        var width = Math.Min((int)Math.Round(area.Width * .90), height * 2);
        return new Rectangle(area.Left + (area.Width - width) / 2, area.Top + (area.Height - height) / 2, width, height);
    }

    protected override void OnLoad(EventArgs args)
    {
        base.OnLoad(args);
        // WinForms may scale the form while it is created. Apply screen-pixel bounds once it has its real DPI.
        var bounds = StartupBounds(launchWorkArea);
        MinimumSize = new Size(Math.Min(bounds.Width, 610 * DeviceDpi / 96), Math.Min(bounds.Height, 450 * DeviceDpi / 96));
        Bounds = bounds;
    }

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        if (windowProperty != null) SetProp(Handle, windowProperty, new IntPtr(1));
    }

    protected override void OnHandleDestroyed(EventArgs args)
    {
        if (windowProperty != null && IsHandleCreated) RemoveProp(Handle, windowProperty);
        base.OnHandleDestroyed(args);
    }

    protected override void OnShown(EventArgs args)
    {
        base.OnShown(args);
        // The first ShowWindow can inherit a minimized state from the launcher.
        BeginInvoke((Action)RevealFromLaunch);
        OpenReader();
    }

    // Keep WS_THICKFRAME and the system resize borders. Only replace the
    // caption while a local PaperWrite toolbar is mounted and ready.
    private bool customCaption, supportsDrag, lastMaximized;
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hwnd);

    private void SetCaption(bool enabled)
    {
        if (customCaption == enabled) return;
        customCaption = enabled;
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x37); // FRAMECHANGED, no move/size/order/activation
    }

    private void ReportCaption()
    {
        if (!customCaption || closing || view.IsDisposed) return;
        lastMaximized = IsZoomed(Handle);
        view.CoreWebView2.PostWebMessageAsString(lastMaximized ? "pt-frame-max" : "pt-frame-normal");
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (customCaption && WindowState != FormWindowState.Minimized && lastMaximized != IsZoomed(Handle))
            ReportCaption();
    }

    protected override void WndProc(ref Message message)
    {
        if (customCaption && message.Msg == 0x83 && message.WParam != IntPtr.Zero) // WM_NCCALCSIZE
        {
            var rect = message.LParam;
            int left = Marshal.ReadInt32(rect), top = Marshal.ReadInt32(rect, 4);
            base.WndProc(ref message);
            int border = Math.Max(0, Marshal.ReadInt32(rect) - left);
            Marshal.WriteInt32(rect, 4, top + (IsZoomed(Handle) ? border : Math.Min(4, border)));
            message.Result = IntPtr.Zero;
            return;
        }
        if (Program.RevealWindowMessage != 0 && message.Msg == Program.RevealWindowMessage)
        {
            RevealFromLaunch();
            return;
        }
        base.WndProc(ref message);
    }

    private void RevealFromLaunch()
    {
        if (closing || IsDisposed) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        else if (IsIconic(Handle)) ShowWindow(Handle, 9); // SW_RESTORE
        Activate();
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool SetProp(IntPtr window, string name, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr RemoveProp(IntPtr window, string name);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);

    private async void OpenReader()
    {
        try
        {
            await server.StartAsync(stopping.Token);
            var profile = Path.Combine(Program.AppHome, "WebView2");
            var legacyProfile = Path.Combine(Program.LegacyHome, "WebView2");
            if (!Directory.Exists(profile) && Directory.Exists(legacyProfile)) profile = legacyProfile;
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (closing) return;
            await view.EnsureCoreWebView2Async(environment);
            if (closing) return;
            var browser = view.CoreWebView2;
            browser.Settings.IsStatusBarEnabled = false;
            try { browser.Settings.IsNonClientRegionSupportEnabled = true; supportsDrag = true; }
            catch (NotImplementedException) { supportsDrag = false; }
            catch (COMException) { supportsDrag = false; }
            browser.NavigationStarting += delegate { SetCaption(false); };
            browser.ProcessFailed += delegate { if (!closing) SetCaption(false); };
            browser.NavigationStarting += VerifyNavigation;
            browser.NewWindowRequested += OpenLink;
            browser.WebMessageReceived += OnWebMessage;
            browser.NavigationCompleted += delegate(object _, CoreWebView2NavigationCompletedEventArgs result)
            {
                if (closing) return;
                if (result.IsSuccess) { view.Visible = true; loading.Visible = false; }
                else { loading.ShowFailure("PaperThink 页面加载失败：" + result.WebErrorStatus); }
            };
            view.Source = server.Origin;
        }
        catch (Exception error)
        {
            if (closing) return;
            Program.LogFailure(error);
            loading.ShowFailure(error is WebView2RuntimeNotFoundException
                ? "未找到 Microsoft Edge WebView2 运行时。安装 WebView2 Runtime 后可使用 PaperThink 桌面版。"
                : "PaperThink 启动失败\r\n" + error.Message);
            server.Dispose();
        }
    }

    private bool IsLocal(Uri uri)
    {
        return uri.Scheme == server.Origin.Scheme && uri.Host == server.Origin.Host && uri.Port == server.Origin.Port;
    }

    private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        Uri uri;
        if (closing || !Uri.TryCreate(args.Source, UriKind.Absolute, out uri) || !IsLocal(uri) || uri.AbsolutePath != "/") return;
        try
        {
            string command = args.TryGetWebMessageAsString();
            if (command == "pt-frame-ready" && supportsDrag) { SetCaption(true); ReportCaption(); return; }
            if (command == "pt-frame-leave") { SetCaption(false); return; }
            if (customCaption)
            {
                if (command == "pt-frame-minimize") { WindowState = FormWindowState.Minimized; return; }
                if (command == "pt-frame-toggle")
                {
                    WindowState = IsZoomed(Handle) ? FormWindowState.Normal : FormWindowState.Maximized;
                    ReportCaption();
                    return;
                }
                if (command == "pt-frame-close") { BeginInvoke((Action)Close); return; }
            }
            if (command != "paperthink-restart-update") return;
            RestartExecutable = Program.PendingRelease(install);
            if (RestartExecutable != null) { Close(); return; }
        }
        catch (InvalidOperationException) { return; }
        catch (IOException error) { Program.LogFailure(error); }
        catch (UnauthorizedAccessException error) { Program.LogFailure(error); }
        view.CoreWebView2.PostWebMessageAsString("paperthink-restart-unavailable");
    }

    private void VerifyNavigation(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        if (closing && args.Uri == "about:blank") return;
        Uri uri;
        args.Cancel = !Uri.TryCreate(args.Uri, UriKind.Absolute, out uri) || !IsLocal(uri);
    }

    private async void OpenLink(object sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        Uri uri;
        if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out uri)) return;
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return;
        if (IsLocal(uri))
        {
            // Keep project PDFs in a second window without losing the active reader.
            var popup = new Form { Text = Program.AppTitle, Icon = Icon, ClientSize = new Size(980, 740), StartPosition = FormStartPosition.CenterParent };
            var pdf = new WebView2 { Dock = DockStyle.Fill };
            popup.Controls.Add(pdf);
            popup.Show(this);
            try
            {
                await pdf.EnsureCoreWebView2Async(view.CoreWebView2.Environment);
                if (popup.IsDisposed) return;
                pdf.CoreWebView2.NavigationStarting += VerifyNavigation;
                pdf.CoreWebView2.NewWindowRequested += OpenLink;
                pdf.CoreWebView2.Navigate(uri.AbsoluteUri);
            }
            catch (Exception error)
            {
                if (!popup.IsDisposed) { popup.Close(); MessageBox.Show(this, error.Message, Program.AppTitle); }
            }
            return;
        }
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Win32Exception error) { MessageBox.Show(this, error.Message, Program.AppTitle); }
    }

    protected override async void OnFormClosing(FormClosingEventArgs args)
    {
        if (!mayClose && args.CloseReason == CloseReason.UserClosing && view.CoreWebView2 != null)
        {
            args.Cancel = true;
            if (closing) return;
            closing = true;
            view.CoreWebView2.Navigate("about:blank");
            await Task.Delay(300); // Allow the page to send its final usage heartbeat.
            mayClose = true;
            Close();
            return;
        }
        closing = true;
        stopping.Cancel();
        base.OnFormClosing(args);
    }

    protected override void OnFormClosed(FormClosedEventArgs args)
    {
        view.Dispose();
        server.Dispose(RestartExecutable != null);
        stopping.Dispose();
        base.OnFormClosed(args);
    }
}

internal sealed class LocalServer : IDisposable
{
    private readonly string install;
    private readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromMilliseconds(520) };
    private readonly string session = Guid.NewGuid().ToString("N");
    private Process child;
    private string failure;
    private bool disposed;
    internal Uri Origin { get; private set; }

    internal LocalServer(string install, int port)
    {
        this.install = install;
        Origin = new Uri("http://127.0.0.1:" + port + "/");
    }

    internal async Task StartAsync(CancellationToken cancellation)
    {
        var app = ResolveAppFolder(install);
        await StartOnPortAsync(app, cancellation);
        if (Origin.Port == 4318 && child.HasExited && failure != null && failure.Contains("EADDRINUSE"))
        {
            child.Dispose();
            Origin = new Uri("http://127.0.0.1:4319/");
            await StartOnPortAsync(app, cancellation);
        }
        if (child.HasExited) throw new InvalidOperationException(failure ?? "本地论文服务未能启动。");
    }

    private static string ResolveAppFolder(string install)
    {
        var pointer = Path.Combine(install, "current-release.txt");
        if (File.Exists(pointer))
        {
            var name = File.ReadAllText(pointer).Trim();
            if (System.Text.RegularExpressions.Regex.IsMatch(name, "^[a-f0-9]{32}$"))
            {
                var release = Path.Combine(install, "releases", name);
                if (File.Exists(Path.Combine(release, "desktop", "backend.mjs"))) return release;
            }
        }
        return Path.Combine(install, "app");
    }

    private async Task StartOnPortAsync(string app, CancellationToken cancellation)
    {
        failure = null;
        child = new Process { StartInfo = new ProcessStartInfo {
            FileName = Path.Combine(install, "runtime", "node.exe"),
            Arguments = "desktop\\backend.mjs " + Origin.Port + " " + session,
            WorkingDirectory = app,
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardError = true,
        }};
        child.ErrorDataReceived += delegate(object _, DataReceivedEventArgs e) { if (!String.IsNullOrWhiteSpace(e.Data)) failure = e.Data; };
        child.Start();
        child.BeginErrorReadLine();
        for (int attempt = 0; attempt < 60; attempt++)
        {
            if (await ReadyAsync()) return;
            cancellation.ThrowIfCancellationRequested();
            if (child.HasExited) { child.WaitForExit(); return; }
            await Task.Delay(160, cancellation);
        }
        throw new TimeoutException("本地论文服务启动超时。");
    }

    private async Task<bool> ReadyAsync()
    {
        try
        {
            var body = await http.GetStringAsync(new Uri(Origin, "paperread/assets/health"));
            var data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(body);
            return data != null && data.ContainsKey("desktopSession") && Equals(data["desktopSession"], session);
        }
        catch (HttpRequestException) { return false; }
        catch (TaskCanceledException) { return false; }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    public void Dispose()
    {
        Dispose(false);
    }

    internal void Dispose(bool waitForExit)
    {
        if (disposed) return;
        disposed = true;
        http.Dispose();
        var process = child;
        child = null;
        if (process != null)
        {
            try
            {
                if (!process.HasExited) process.StandardInput.Close();
                if (waitForExit && !process.WaitForExit(2500))
                {
                    process.Kill();
                    process.WaitForExit(1200);
                }
            }
            catch (IOException) { }
            catch (InvalidOperationException) { }
            catch (Win32Exception) { }
            finally { process.Dispose(); }
        }
    }
}
