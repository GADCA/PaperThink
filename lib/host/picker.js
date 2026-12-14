/**
 * Native OS folder picker for standalone PaperThink.
 *
 * Opens a local folder selection dialog on the machine running the server
 * (Windows modern Explorer IFileOpenDialog with FolderBrowserDialog fallback,
 * macOS osascript, Linux zenity/kdialog).
 *
 * Returns `{ path: string | null, cancelled: boolean }`.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PICKER_TIMEOUT_MS = 5 * 60 * 1000; // user may browse for a few minutes

// A browser File URL expires when the window closes. Only the native selection
// may grant persistent access to a single PDF, never a path supplied by RPC.
export async function pickPDF() {
  try {
    let result;
    const options = {timeout:PICKER_TIMEOUT_MS};
    if (process.platform === 'win32') {
      const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Filter = 'PDF (*.pdf)|*.pdf'
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
try {
  if ($dlg.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dlg.FileName) }
} finally { $top.Dispose(); $dlg.Dispose() }
`;
      result = await runExec('powershell.exe',['-NoProfile','-NonInteractive','-STA','-EncodedCommand',
        Buffer.from(script,'utf16le').toString('base64')],options);
    } else if (process.platform === 'darwin') {
      result = await runExec('osascript',['-e','POSIX path of (choose file of type {"com.adobe.pdf"})'],options);
    } else {
      result = await runExec('zenity',['--file-selection','--file-filter=*.pdf *.PDF'],options);
    }
    return result.stdout.trim() || null;
  } catch (e) {
    if ((process.platform === 'linux' && e.code === 1) || /-128/.test(e.stderr)) return null;
    throw Error('无法打开 PDF 选择窗口，请检查系统文件选择器。');
  }
}

function runExec(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 2 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function existingDir(dir) {
  if (!dir || typeof dir !== 'string') return '';
  const trimmed = dir.trim();
  if (!trimmed) return '';
  try {
    const resolved = path.resolve(trimmed);
    const st = fs.statSync(resolved);
    return st.isDirectory() ? resolved : path.dirname(resolved);
  } catch {
    return '';
  }
}

/**
 * Windows PowerShell script that prefers the modern Vista/Win10+ Explorer
 * IFileOpenDialog (FOS_PICKFOLDERS) and falls back to WinForms FolderBrowserDialog.
 * Outputs UTF-8 path on stdout (empty when cancelled).
 */
function buildWindowsPickerScript(initialDir, title) {
  const safeTitle = String(title || '选择论文工程文件夹').replace(/'/g, "''");
  const safeInit = String(initialDir || '').replace(/'/g, "''");
  return `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$title = '${safeTitle}'
$initDir = '${safeInit}'

$cs = @'
using System;
using System.Runtime.InteropServices;

public static class PaperThinkFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  private class FileOpenDialogRCW {}

  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IShellItem psi, int alignment);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
    void GetResults(out IntPtr ppenum);
    void GetSelectedItems(out IntPtr ppsai);
  }

  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
  private static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, out IShellItem ppv);

  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();

  private const uint FOS_PICKFOLDERS = 0x00000020;
  private const uint FOS_FORCEFILESYSTEM = 0x00000040;
  private const uint FOS_PATHMUSTEXIST = 0x00000800;
  private const uint SIGDN_FILESYSPATH = 0x80058000;
  private const int ERROR_CANCELLED = unchecked((int)0x800704C7);

  public static string Pick(string title, string initialDir) {
    IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialogRCW();
    try {
      uint options;
      dialog.GetOptions(out options);
      dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
      if (!string.IsNullOrEmpty(title)) dialog.SetTitle(title);
      if (!string.IsNullOrEmpty(initialDir)) {
        Guid iid = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe");
        IShellItem folder;
        if (SHCreateItemFromParsingName(initialDir, IntPtr.Zero, ref iid, out folder) == 0 && folder != null) {
          dialog.SetFolder(folder);
          Marshal.ReleaseComObject(folder);
        }
      }
      int hr = dialog.Show(GetForegroundWindow());
      if (hr == ERROR_CANCELLED) return "";
      if (hr != 0) Marshal.ThrowExceptionForHR(hr);
      IShellItem item;
      dialog.GetResult(out item);
      if (item == null) return "";
      try {
        string path;
        item.GetDisplayName(SIGDN_FILESYSPATH, out path);
        return path ?? "";
      } finally {
        Marshal.ReleaseComObject(item);
      }
    } finally {
      Marshal.ReleaseComObject(dialog);
    }
  }
}
'@

try {
  Add-Type -TypeDefinition $cs -ErrorAction Stop
  $picked = [PaperThinkFolderPicker]::Pick($title, $initDir)
  if ($picked) { [Console]::Out.Write($picked) }
  exit 0
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.Description = $title
  $dlg.ShowNewFolderButton = $false
  if ($initDir -and (Test-Path -LiteralPath $initDir)) {
    $dlg.SelectedPath = $initDir
  }
  $top = New-Object System.Windows.Forms.Form
  $top.TopMost = $true
  $res = $dlg.ShowDialog($top)
  $top.Dispose()
  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) {
    [Console]::Out.Write($dlg.SelectedPath)
  }
  $dlg.Dispose()
  exit 0
}
`;
}

async function pickDirectoryWindows(initialDir, title) {
  const script = buildWindowsPickerScript(initialDir, title);
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { stdout } = await runExec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
    { timeout: PICKER_TIMEOUT_MS },
  );
  const selected = stdout.trim();
  return { path: selected || null, cancelled: !selected };
}

async function pickDirectoryMac(initialDir, title) {
  const prompt = String(title || 'Choose LaTeX Paper Folder').replace(/"/g, '\\"');
  const defaultLoc = initialDir ? ` default location POSIX file "${initialDir.replace(/"/g, '\\"')}"` : '';
  const script = `POSIX path of (choose folder with prompt "${prompt}"${defaultLoc})`;
  try {
    const { stdout } = await runExec('osascript', ['-e', script], { timeout: PICKER_TIMEOUT_MS });
    const selected = stdout.trim().replace(/\/+$/, '');
    return { path: selected || null, cancelled: !selected };
  } catch (error) {
    if (/User canceled|-128/i.test(String(error && error.stderr ? error.stderr : error.message))) {
      return { path: null, cancelled: true };
    }
    throw error;
  }
}

async function pickDirectoryLinux(initialDir, title) {
  const args = ['--file-selection', '--directory', `--title=${title || 'Choose LaTeX Paper Folder'}`];
  if (initialDir) args.push(`--filename=${initialDir}/`);
  try {
    const { stdout } = await runExec('zenity', args, { timeout: PICKER_TIMEOUT_MS });
    const selected = stdout.trim();
    return { path: selected || null, cancelled: !selected };
  } catch (error) {
    if (error && error.code === 1) return { path: null, cancelled: true };
    throw error;
  }
}

/**
 * RPC handler: open a native OS folder selection dialog.
 * params: { initialDir?: string, title?: string }
 */
export async function pickDirectory(params = {}) {
  const initialDir = existingDir(params.initialDir);
  const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : '选择论文工程文件夹';
  try {
    if (process.platform === 'win32') return await pickDirectoryWindows(initialDir, title);
    if (process.platform === 'darwin') return await pickDirectoryMac(initialDir, title);
    return await pickDirectoryLinux(initialDir, title);
  } catch (error) {
    const err = new Error(`无法打开系统文件夹选择框: ${error && error.message ? error.message : error}`);
    err.code = 'PICKER_FAILED';
    throw err;
  }
}
