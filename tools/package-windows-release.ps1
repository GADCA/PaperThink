[CmdletBinding()]
param(
    [string]$Version,
    [string]$OutputDirectory,
    [string]$ChannelConfig,
    [string]$UpdateSigningKeyFile,
    [string]$NodePath = (Get-Command node.exe -ErrorAction Stop).Source
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($ChannelConfig -or $UpdateSigningKeyFile) { throw 'Beta packages must not publish an update feed.' }
$package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
if (-not $Version) { $Version = $package.version }
if ($Version -notmatch '^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$') { throw 'Version must use major.minor.patch.' }
if ([bool]$ChannelConfig -ne [bool]$UpdateSigningKeyFile) { throw 'Supply ChannelConfig and UpdateSigningKeyFile together.' }
if (-not $OutputDirectory) { $OutputDirectory = Join-Path $root "dist\windows\release-$Version" }
$out = [IO.Path]::GetFullPath($OutputDirectory)
if ((Test-Path -LiteralPath $out) -and @(Get-ChildItem -LiteralPath $out -Force).Count) { throw "Output folder must be empty: $out" }
New-Item -ItemType Directory -Path $out -Force | Out-Null
$work = Join-Path $root ('.tmp-audit\windows-package-' + [guid]::NewGuid().ToString('N'))
$bundle = Join-Path $work 'snapshot'
$zip = Join-Path $work 'PaperThink.Bundle.zip'
& (Join-Path $PSScriptRoot 'build-windows.ps1') -OutputDirectory $bundle -NodePath $NodePath
if ($Version -cne $package.version) {
    $package.version = $Version
    [IO.File]::WriteAllText((Join-Path $bundle 'app\package.json'), ($package | ConvertTo-Json -Depth 20))
}
$license = Join-Path $bundle 'runtime\Node.js-LICENSE.txt'
if (-not (Test-Path -LiteralPath $license -PathType Leaf)) {
    $nodeVersion = (& $NodePath --version).Trim()
    if ($nodeVersion -notmatch '^v\d+\.\d+\.\d+$') { throw 'A stable Node.js runtime is required for public distribution.' }
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile $license
}
$prepareArgs = @((Join-Path $PSScriptRoot 'prepare-windows-release.mjs'), $bundle, $out, $Version)
if ($ChannelConfig) { $prepareArgs += (Resolve-Path -LiteralPath $ChannelConfig).Path, (Resolve-Path -LiteralPath $UpdateSigningKeyFile).Path }
& $NodePath @prepareArgs
if ($LASTEXITCODE -ne 0) { throw 'Windows update feed preparation failed.' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($bundle, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exeName = "PaperThink-Setup-$Version-beta.1-x64.exe"
$exe = Join-Path $out $exeName
$assemblyVersion = Join-Path $work 'SetupVersion.cs'
[IO.File]::WriteAllText($assemblyVersion, "[assembly: System.Reflection.AssemblyInformationalVersion(""$Version"")]")
$compilerArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    "/out:$exe", "/win32icon:$(Join-Path $root 'icon.ico')",
    "/win32manifest:$(Join-Path $root 'desktop\PaperThink.manifest')",
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll', '/reference:Microsoft.CSharp.dll',
    "/resource:$zip,PaperThink.Bundle.zip",
    "/resource:$(Join-Path $root 'desktop\installer-cover.jpg'),PaperThink.InstallerCover.jpg",
    "/resource:$(Join-Path $root 'assets\icons\icon-192.png'),PaperThink.Brand.png",
    "/resource:$(Join-Path $root 'docs\USER_AGREEMENT.md'),PaperThink.UserAgreement.md",
    "/resource:$(Join-Path $root 'docs\PRIVACY_NOTICE.md'),PaperThink.PrivacyNotice.md",
    (Join-Path $root 'desktop\Setup.cs'), (Join-Path $root 'desktop\InstallWindow.cs'),
    (Join-Path $root 'desktop\InstallDocuments.cs'), $assemblyVersion
)
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'PaperThink installer compilation failed.' }

# Match the installed layout so an extracted portable copy can use the same signed incremental updates.
$metadata = Get-Content -LiteralPath (Join-Path $bundle 'desktop-version.json') -Raw | ConvertFrom-Json
$portableRoot = Join-Path $work 'portable'
$portableReleases = Join-Path $portableRoot 'desktop-releases'
$portableSnapshot = Join-Path $portableReleases $metadata.id
New-Item -ItemType Directory -Path $portableReleases | Out-Null
Copy-Item -LiteralPath $bundle -Destination $portableSnapshot -Recurse
Move-Item -LiteralPath (Join-Path $portableSnapshot 'update-channel.json') -Destination $portableRoot
Copy-Item -LiteralPath (Join-Path $portableSnapshot 'PaperThink.exe') -Destination $portableRoot
[IO.File]::WriteAllText((Join-Path $portableRoot 'current-desktop-release.txt'), $metadata.id + "`n")
$portableZip = Join-Path $out "PaperThink-Portable-$Version-beta.1-x64.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($portableRoot, $portableZip, [IO.Compression.CompressionLevel]::Optimal, $false)
Get-FileHash -Algorithm SHA256 -LiteralPath $exe, $portableZip | ForEach-Object {
    '{0}  {1}' -f $_.Hash.ToLowerInvariant(), (Split-Path -Leaf $_.Path)
} | Set-Content -Encoding ascii -LiteralPath (Join-Path $out 'SHA256SUMS.txt')
Write-Output $exe, $portableZip
