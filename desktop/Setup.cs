using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("PaperThink Setup")]
[assembly: AssemblyProduct("PaperThink")]
[assembly: AssemblyDescription("PaperThink Windows Installer")]

internal static class Setup
{
    private const string Current = "current-desktop-release.txt";
    private const string Previous = "previous-desktop-release.txt";
    private const string Channel = "update-channel.json";
    private static readonly string[] Required = {
        "PaperThink.exe", "app\\desktop\\backend.mjs", "app\\client.js",
        "runtime\\node.exe", "runtime\\WebView2Loader.dll", "desktop-version.json"
    };

    public sealed class VersionInfo
    {
        public string id { get; set; }
        public string version { get; set; }
    }

    [STAThread]
    internal static int Main(string[] args)
    {
        Environment.SetEnvironmentVariable("PAPERTHINK_HOME", Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperThink", "Beta", "Profile"));
        var quiet = Array.IndexOf(args, "--quiet") >= 0;
        try
        {
            var index = Array.IndexOf(args, "--install-to");
            var custom = index >= 0;
            var addShortcuts = !quiet || !custom || Array.IndexOf(args, "--create-shortcuts") >= 0;
            if (custom && index + 1 >= args.Length) throw new ArgumentException("--install-to 需要指定安装目录。");
            var root = custom ? args[index + 1] : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperThink", "Beta", "WindowsApp");
            if (quiet)
            {
                if (Array.IndexOf(args, "--accept-terms") < 0)
                    throw new InvalidOperationException("静默安装前请阅读随附的《PaperThink 软件使用协议》，然后明确传入 --accept-terms。");
                InstallWithLock(InstallPath(root), addShortcuts);
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new InstallWindow(root, directory =>
            {
                var readerWasOpen = InstallWithLock(InstallPath(directory), addShortcuts);
                // A profile that cannot store a receipt will ask for confirmation at first use.
                try { InstallDocuments.RecordAgreement(WriteAtomically); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                return readerWasOpen;
            }))
            {
                if (window.ShowDialog() != DialogResult.OK) return 0;
                if (window.OpenAfterInstall)
                {
                    root = InstallPath(window.InstalledPath);
                    Process.Start(new ProcessStartInfo(Path.Combine(root, "PaperThink.exe")) { WorkingDirectory = root, UseShellExecute = false });
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!quiet) MessageBox.Show(error.Message, "PaperThink Beta 安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static string InstallPath(string input)
    {
        var path = input.Trim().Trim('"');
        if (!Regex.IsMatch(path, @"^(?:[a-zA-Z]:[\\/]|\\\\[^\\]+\\[^\\]+)"))
            throw new ArgumentException("请选择完整的安装目录。");
        var full = Path.GetFullPath(path);
        if (String.Equals(full.TrimEnd('\\', '/'), Path.GetPathRoot(full).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("请在磁盘内选择一个文件夹作为安装目录。");
        var betaMarker = Path.Combine(full, "paperthink-beta.txt");
        if (Directory.Exists(full) && !File.Exists(betaMarker) &&
            (File.Exists(Path.Combine(full, "PaperThink.exe")) || File.Exists(Path.Combine(full, Current))))
            throw new InvalidOperationException("此目录已安装 PaperThink，请为测试版选择独立目录。");
        return full;
    }

    // Return whether an existing reader should be closed before starting the new installation.
    private static bool InstallWithLock(string root, bool addShortcuts)
    {
        using (var installer = new Mutex(false, "Local\\PaperThink.Beta.Install"))
        using (var reader = new Mutex(false, "Local\\PaperRead.Desktop.14318"))
        {
            if (!Acquire(installer)) throw new InvalidOperationException("另一个 PaperThink 安装正在进行。");
            try
            {
                var readerIsIdle = Acquire(reader);
                try
                {
                    // A separate folder with no launcher cannot be in use by PaperThink.
                    if (!readerIsIdle && File.Exists(Path.Combine(root, "PaperThink.exe")))
                        throw new InvalidOperationException("请先保存工作并退出当前 PaperThink，再更新这个安装目录。");
                    Install(root, addShortcuts);
                    return !readerIsIdle;
                }
                finally { if (readerIsIdle) reader.ReleaseMutex(); }
            }
            finally { installer.ReleaseMutex(); }
        }
    }

    private static bool Acquire(Mutex mutex)
    {
        try { return mutex.WaitOne(0); }
        catch (AbandonedMutexException) { return true; }
    }

    private static void Install(string root, bool addShortcuts)
    {
        var launcher = Path.Combine(root, "PaperThink.exe");
        if (Directory.Exists(root) && !File.Exists(launcher) && Directory.GetFileSystemEntries(root).Length != 0)
            throw new InvalidOperationException("安装目录中已有其他文件，请使用空目录。");
        var releases = Path.Combine(root, "desktop-releases");
        Directory.CreateDirectory(releases);
        // Check the launcher directory before extracting the application.
        using (File.Create(Path.Combine(root, ".setup-" + Guid.NewGuid().ToString("N")),
            1, FileOptions.DeleteOnClose)) { }
        var stage = Path.Combine(releases, ".setup-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            Extract(stage);
            var metadata = new JavaScriptSerializer().Deserialize<VersionInfo>(File.ReadAllText(Path.Combine(stage, "desktop-version.json")));
            if (metadata == null || !Regex.IsMatch(metadata.id ?? "", "^[a-f0-9]{32}$"))
                throw new InvalidDataException("安装包版本信息无效。");
            foreach (var file in Required)
                if (!File.Exists(Path.Combine(stage, file))) throw new InvalidDataException("安装包缺少 " + file);
            var channel = File.ReadAllBytes(Path.Combine(stage, Channel));
            File.Delete(Path.Combine(stage, Channel));
            var destination = Path.Combine(releases, metadata.id);
            if (!Directory.Exists(destination)) Directory.Move(stage, destination);
            else if (Array.Exists(Required, file => !File.Exists(Path.Combine(destination, file))))
                throw new IOException("同版本文件不完整，请先移走损坏的版本目录后重试。");

            var desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            var active = Path.Combine(root, Current);
            var previous = File.Exists(active) ? File.ReadAllText(active).Trim() : "";
            if (previous != metadata.id && Regex.IsMatch(previous, "^[a-f0-9]{32}$"))
                WriteAtomically(Path.Combine(root, Previous), Encoding.ASCII.GetBytes(previous + "\n"));
            WriteAtomically(Path.Combine(root, Channel), channel);
            WriteAtomically(launcher, File.ReadAllBytes(Path.Combine(destination, "PaperThink.exe")));
            WriteAtomically(Path.Combine(root, "paperthink-beta.txt"), Encoding.ASCII.GetBytes("beta"));
            WriteAtomically(active, Encoding.ASCII.GetBytes(metadata.id + "\n"));
            if (addShortcuts)
            {
                TryShortcut(desktop, launcher, root);
                TryShortcut(Environment.GetFolderPath(Environment.SpecialFolder.Programs), launcher, root);
            }
        }
        finally
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }

    private static void Extract(string folder)
    {
        var prefix = Path.GetFullPath(folder) + Path.DirectorySeparatorChar;
        using (var embedded = Assembly.GetExecutingAssembly().GetManifestResourceStream("PaperThink.Bundle.zip"))
        using (var archive = new ZipArchive(embedded, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                if (String.IsNullOrEmpty(entry.Name)) continue;
                var destination = Path.GetFullPath(Path.Combine(folder, entry.FullName));
                if (!destination.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("安装包中有无效路径。");
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                entry.ExtractToFile(destination);
            }
        }
    }

    private static string FileDigest(string file)
    {
        using (var hash = SHA256.Create())
        using (var stream = File.OpenRead(file)) return Convert.ToBase64String(hash.ComputeHash(stream));
    }

    private static void WriteAtomically(string destination, byte[] bytes)
    {
        var temporary = destination + ".setup-" + Guid.NewGuid().ToString("N");
        try
        {
            File.WriteAllBytes(temporary, bytes);
            if (File.Exists(destination)) File.Replace(temporary, destination, null);
            else File.Move(temporary, destination);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static void TryShortcut(string folder, string launcher, string root)
    {
        if (String.IsNullOrEmpty(folder)) return;
        var link = Path.Combine(folder, "PaperThink Beta.lnk");
        try
        {
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic shortcut = shell.CreateShortcut(link);
            if (File.Exists(link))
            {
                string target = shortcut.TargetPath;
                if (!String.Equals(target, launcher, StringComparison.OrdinalIgnoreCase) && !IsInstalledLauncher(target)) return;
            }
            shortcut.TargetPath = launcher;
            shortcut.WorkingDirectory = root;
            shortcut.IconLocation = launcher + ",0";
            shortcut.Description = "PaperThink Beta";
            shortcut.Save();
        }
        catch (Exception) { /* The installed launcher is usable without shortcuts. */ }
    }

    private static bool IsInstalledLauncher(string target)
    {
        if (!String.Equals(Path.GetFileName(target), "PaperThink.exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(target)) return false;
        var folder = Path.GetDirectoryName(target);
        return File.Exists(Path.Combine(folder, Current)) || File.Exists(Path.Combine(folder, "current-release.txt"));
    }
}
