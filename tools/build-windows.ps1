[CmdletBinding()]
param(
    [string]$NodePath = (Get-Command node.exe -ErrorAction Stop).Source,
    [string]$WebViewPackage,
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $root 'dist\windows' }
$cache = Join-Path $root '.tmp-audit\windows-sdk'
$version = '1.0.4370.26'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw '.NET Framework 4.8 compiler was not found.' }
$nodeMajor = & $NodePath -p 'process.versions.node.split(".")[0]'
$nodeArchitecture = & $NodePath -p 'process.arch'
if (($nodeMajor -as [int]) -lt 18 -or $nodeArchitecture -ne 'x64') { throw 'An x64 Node.js 18+ executable is required to bundle the Windows backend.' }

New-Item -ItemType Directory -Path $out, $cache -Force | Out-Null
if (-not $WebViewPackage) {
    $WebViewPackage = Join-Path $cache "microsoft.web.webview2.$version.nupkg"
    if (-not (Test-Path -LiteralPath $WebViewPackage -PathType Leaf)) {
        $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
        $download = "$WebViewPackage.download"
        Invoke-WebRequest -Uri $url -OutFile $download
        Move-Item -LiteralPath $download -Destination $WebViewPackage
    }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$sdk = Join-Path $cache $version
New-Item -ItemType Directory -Path $sdk -Force | Out-Null
$archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $WebViewPackage).Path)
try {
    $assets = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-SDK-LICENSE.txt'
    }
    foreach ($item in $assets.GetEnumerator()) {
        $entry = $archive.GetEntry($item.Key)
        if (-not $entry) { throw "Missing file in WebView2 SDK: $($item.Key)" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $sdk $item.Value), $true)
    }
} finally { $archive.Dispose() }

$runtime = Join-Path $out 'runtime'
$app = Join-Path $out 'app'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
& $NodePath (Join-Path $root 'tools\build-client.mjs')
if ($LASTEXITCODE -ne 0) { throw 'PaperThink client build failed.' }
. (Join-Path $PSScriptRoot 'windows-app-payload.ps1')
Copy-PaperThinkAppPayload -Project $root -Destination $app
Copy-Item -LiteralPath $NodePath -Destination (Join-Path $runtime 'node.exe') -Force
$nodeLicense = Join-Path (Split-Path -Parent $NodePath) 'LICENSE'
if (Test-Path -LiteralPath $nodeLicense -PathType Leaf) {
    Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $runtime 'Node.js-LICENSE.txt') -Force
}
Copy-Item -LiteralPath (Join-Path $sdk 'WebView2Loader.dll'), (Join-Path $sdk 'WebView2-SDK-LICENSE.txt') -Destination $runtime -Force

$core = Join-Path $sdk 'Microsoft.Web.WebView2.Core.dll'
$winForms = Join-Path $sdk 'Microsoft.Web.WebView2.WinForms.dll'
$exe = Join-Path $out 'PaperThink.exe'
$launcherInputs = @(
    $compiler, $PSCommandPath, $core, $winForms, (Join-Path $root 'icon.ico'),
    (Join-Path $root 'desktop\PaperThink.manifest'), (Join-Path $root 'assets\icons\icon-192.png'),
    (Join-Path $root 'desktop\Program.cs'), (Join-Path $root 'desktop\StartupPanel.cs')
)
$launcherStream = [IO.MemoryStream]::new([Text.Encoding]::ASCII.GetBytes(
    ((Get-FileHash -LiteralPath $launcherInputs | ForEach-Object Hash) -join ',')
))
try { $launcherKey = (Get-FileHash -InputStream $launcherStream).Hash }
finally { $launcherStream.Dispose() }
$cachedLauncher = Join-Path $cache "PaperThink-Desktop-$launcherKey.exe"
if (Test-Path -LiteralPath $cachedLauncher -PathType Leaf) {
    Copy-Item -LiteralPath $cachedLauncher -Destination $exe -Force
    Write-Output $exe
    return
}
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    "/out:$exe" "/win32icon:$(Join-Path $root 'icon.ico')" `
    "/win32manifest:$(Join-Path $root 'desktop\PaperThink.manifest')" `
    /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll `
    "/reference:$core" "/reference:$winForms" `
    "/resource:$core,Microsoft.Web.WebView2.Core.dll" "/resource:$winForms,Microsoft.Web.WebView2.WinForms.dll" `
    "/resource:$(Join-Path $root 'assets\icons\icon-192.png'),PaperThink.Brand.png" `
    (Join-Path $root 'desktop\Program.cs') (Join-Path $root 'desktop\StartupPanel.cs')
if ($LASTEXITCODE -ne 0) { throw 'PaperThink Windows executable build failed.' }
$cacheStage = "$cachedLauncher.$([guid]::NewGuid().ToString('N')).tmp"
Copy-Item -LiteralPath $exe -Destination $cacheStage
try { [IO.File]::Move($cacheStage, $cachedLauncher) }
catch [IO.IOException] {
    if (-not (Test-Path -LiteralPath $cachedLauncher -PathType Leaf)) { throw }
    Remove-Item -LiteralPath $cacheStage
}
Write-Output $exe
