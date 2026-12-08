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
if (-not $Version) { $Version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version }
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
$exeName = "PaperThink-Setup-$Version-x64.exe"
$exe = Join-Path $out $exeName
$assemblyVersion = Join-Path $work 'SetupVersion.cs'
[IO.File]::WriteAllText($assemblyVersion, "[assembly: System.Reflection.AssemblyInformationalVersion(""$Version"")]")
$compilerArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    "/out:$exe", "/win32icon:$(Join-Path $root 'icon.ico')",
    "/win32manifest:$(Join-Path $root 'desktop\PaperThink.manifest')",
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/reference:System.Web.Extensions.dll', '/reference:Microsoft.CSharp.dll',
    "/resource:$zip,PaperThink.Bundle.zip", (Join-Path $root 'desktop\Setup.cs'), $assemblyVersion
)
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'PaperThink installer compilation failed.' }
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash.ToLowerInvariant()
"$hash  $exeName" | Set-Content -Encoding ascii -LiteralPath (Join-Path $out 'SHA256SUMS.txt')
Write-Output $exe
