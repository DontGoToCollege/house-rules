# Checks house-rules and publishes the committed, pushed version as a GitHub Release.
#   .\publish.ps1            validate, run the hooks' self-check, release v<version>
#   .\publish.ps1 -CheckOnly the checks alone (run it before committing)
param([switch]$CheckOnly)
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$version = (Get-Content .claude-plugin\plugin.json -Raw | ConvertFrom-Json).version
claude plugin validate . | Out-Null
if ($LASTEXITCODE) { claude plugin validate . ; Write-Host 'Not released: the plugin does not validate.'; exit 1 }
$env:NODE_NO_WARNINGS = '1'
node tools\selftest.mjs
if ($LASTEXITCODE) { Write-Host 'Not released: the self-check failed.'; exit 1 }
if ($CheckOnly) { exit 0 }
if (git status --porcelain) { Write-Host 'Not released: commit the changes first.'; exit 1 }
git fetch -q
if ((git rev-parse HEAD) -ne (git rev-parse '@{u}')) { Write-Host 'Not released: push first (as its own command, so the push check sees it).'; exit 1 }
if (gh release list --limit 200 --json tagName -q '.[].tagName' | Where-Object { $_ -eq "v$version" }) { Write-Host "Not released: v$version is already out. Raise the version in .claude-plugin\plugin.json."; exit 1 }
$OutputEncoding = New-Object Text.UTF8Encoding $false   # the notes go through a pipe: as an argument, a quote mark in them breaks the command
(git log "$(git describe --tags --abbrev=0)..HEAD" --reverse --format=%B | Where-Object { $_ -notmatch '^Co-Authored-By' } | Out-String).Trim() | gh release create "v$version" --title "house-rules $version" --notes-file -
if ($LASTEXITCODE) { Write-Host "Not released: GitHub refused it."; exit 1 }
