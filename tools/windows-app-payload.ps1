function Copy-PaperThinkAppPayload([string]$Project, [string]$Destination) {
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $desktop = Join-Path $Destination 'desktop'
    New-Item -ItemType Directory -Path $desktop -Force | Out-Null
    foreach ($relative in @('server.js', 'package.json', 'client.js', 'icon.png', 'icon.ico', 'assets', 'lib', 'vendor', 'examples')) {
        Copy-Item -LiteralPath (Join-Path $Project $relative) -Destination $Destination -Recurse -Force
    }
    Copy-Item -LiteralPath (Join-Path $Project 'desktop\backend.mjs') -Destination $desktop -Force
    $docs = Join-Path $Destination 'docs'
    New-Item -ItemType Directory -Path $docs -Force | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $Project 'docs') -File -Filter 'RELEASE_NOTES_*.md' |
        ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $docs -Force }
    foreach ($document in @('USER_AGREEMENT.md', 'PRIVACY_NOTICE.md')) {
        Copy-Item -LiteralPath (Join-Path $Project "docs\$document") -Destination $docs -Force
    }
}
