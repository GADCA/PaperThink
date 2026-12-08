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
        var quiet = Array.IndexOf(args, "--quiet") >= 0;
        try
        {
            var index = Array.IndexOf(args, "--install-to");
            var custom = index >= 0;
            var root = custom ? Path.GetFullPath(args[index + 1]) : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PaperThink", "WindowsApp");
            if (!quiet && MessageBox.Show("将 PaperThink 安装到当前用户的程序目录？\n\n" + root,
                "安装 PaperThink", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 0;

            using (var installer = new Mutex(false, "Local\\PaperThink.Install"))
            using (var reader = new Mutex(false, "Local\\PaperRead.Desktop.4318"))
            {
                if (!Acquire(installer)) throw new InvalidOperationException("另一个 PaperThink 安装正在进行。");
                try
                {
                    if (!Acquire(reader)) throw new InvalidOperationException("请先关闭 PaperThink 窗口，再运行安装程序。");
                    try { Install(root, !custom); }
                    finally { reader.ReleaseMutex(); }
                }
                finally { installer.ReleaseMutex(); }
            }
            if (!quiet && MessageBox.Show("PaperThink 安装完成。现在打开？", "安装 PaperThink",
                MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
            {
                Process.Start(new ProcessStartInfo(Path.Combine(root, "PaperThink.exe")) { WorkingDirectory = root, UseShellExecute = false });
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!quiet) MessageBox.Show(error.Message, "PaperThink 安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            else Console.Error.WriteLine(error.Message);
            return 1;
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
            var oldDesktop = Path.Combine(desktop, "PaperThink.exe");
            var replaceDesktop = addShortcuts && File.Exists(launcher) && File.Exists(oldDesktop) &&
                FileDigest(oldDesktop) == FileDigest(launcher);
            var active = Path.Combine(root, Current);
            var previous = File.Exists(active) ? File.ReadAllText(active).Trim() : "";
            if (previous != metadata.id && Regex.IsMatch(previous, "^[a-f0-9]{32}$"))
                WriteAtomically(Path.Combine(root, Previous), Encoding.ASCII.GetBytes(previous + "\n"));
            WriteAtomically(Path.Combine(root, Channel), channel);
            WriteAtomically(launcher, File.ReadAllBytes(Path.Combine(destination, "PaperThink.exe")));
            WriteAtomically(active, Encoding.ASCII.GetBytes(metadata.id + "\n"));
            if (addShortcuts)
            {
                if (replaceDesktop) WriteAtomically(oldDesktop, File.ReadAllBytes(launcher));
                else TryShortcut(desktop, launcher, root);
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
        var link = Path.Combine(folder, "PaperThink.lnk");
        try
        {
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic shortcut = shell.CreateShortcut(link);
            if (File.Exists(link) && !String.Equals((string)shortcut.TargetPath, launcher, StringComparison.OrdinalIgnoreCase)) return;
            shortcut.TargetPath = launcher;
            shortcut.WorkingDirectory = root;
            shortcut.IconLocation = launcher + ",0";
            shortcut.Description = "PaperThink";
            shortcut.Save();
        }
        catch (Exception) { /* The installed launcher is usable without shortcuts. */ }
    }
}
