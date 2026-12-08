[CmdletBinding()]
param([string]$InstallDirectory)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $InstallDirectory) {
    $InstallDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PaperThink\WindowsApp'
}
$install = (Resolve-Path -LiteralPath $InstallDirectory).Path
if (Test-Path -LiteralPath (Join-Path $install 'current-desktop-release.txt')) {
    throw 'This is a public Windows installation. Build a new version with package-windows-release.ps1.'
}
$node = Join-Path $install 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $node -PathType Leaf) -or -not (Test-Path -LiteralPath (Join-Path $install 'PaperThink.exe') -PathType Leaf)) {
    throw "PaperThink is not installed at $install"
}

$lock = [IO.File]::Open((Join-Path $install 'publish.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    & $node (Join-Path $root 'tools\build-client.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'PaperThink client build failed.' }
    . (Join-Path $PSScriptRoot 'windows-app-payload.ps1')
    $id = [Guid]::NewGuid().ToString('N')
    $release = Join-Path (Join-Path $install 'releases') $id
    Copy-PaperThinkAppPayload -Project $root -Destination $release

    # The pointer is replaced atomically after copying the complete snapshot.
    # A running window's server keeps its absolute path to the previous snapshot.
    $pointer = Join-Path $install 'current-release.txt'
    $next = Join-Path $install "current-release-$id.tmp"
    [IO.File]::WriteAllText($next, $id)
    if (Test-Path -LiteralPath $pointer -PathType Leaf) { [IO.File]::Replace($next, $pointer, (Join-Path $install 'previous-release.txt')) }
    else { [IO.File]::Move($next, $pointer) }
    Write-Output $release
} finally { $lock.Dispose() }
