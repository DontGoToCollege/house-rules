<# Joins finished swarm lanes into the project one at a time, building and checking after each, and records the result.
The release gate in hooks/register.ts reads that record (<git dir>\claude-work\joined.json).

    Join-Lanes.ps1 -Repo <project> -Lanes <copy>,<copy> -Build "<command>" [-Check "<command>"] -Start "<command>"|none
    Join-Lanes.ps1 -Repo <project> -Hold <copy> -Why "<reason>"     leave a lane out of this release
    Join-Lanes.ps1 -Repo <project> -CleanUp                         after the release: remove the copies that were joined

-Start starts the built app in its test mode, checks a window really opened and closes it (self-tests pass on an app that never
shows one). -Start none is for a project with nothing to start.
-Build, -Check and -Start are PowerShell commands run in the joining copy (.claude\worktrees\_join), which matches the project folder; a non-zero exit code means they failed.
A lane that conflicts, or breaks the build, the check or the start, is taken back out and the others carry on. Nothing is pushed.
Exit code: 0 all joined, 1 at least one lane wasn't, 2 couldn't start. #>
param([Parameter(Mandatory)][string]$Repo, [string[]]$Lanes, [string]$Build, [string]$Check, [string]$Start, [string]$Hold, [string]$Why, [switch]$CleanUp)
$ErrorActionPreference = 'Continue'   # PowerShell 5.1 turns git's progress lines into errors under 'Stop'

try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }   # git writes UTF-8; without a console there's nothing to set
function Stop-Join($text) { Write-Host "NOT STARTED: $text"; exit 2 }
function Invoke-Git($dir, [string[]]$a) {
    $out = & git -C $dir @a 2>&1 | ForEach-Object { "$_" }
    [pscustomobject]@{ ok = $LASTEXITCODE -eq 0; text = ($out -join "`n").Trim() }
}
function Invoke-Step($command) {
    $log = [IO.Path]::GetTempFileName()
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("`$ProgressPreference='SilentlyContinue'; Set-Location -LiteralPath '$($work -replace "'", "''")'; $command; if (`$LASTEXITCODE) { exit `$LASTEXITCODE } elseif (-not `$?) { exit 1 }"))
    & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded *> $log
    $code = $LASTEXITCODE
    $tail = if ($code) { (Get-Content $log | Where-Object { $_ -match '\S' } | Select-Object -Last 12) -join "`n" }
    Remove-Item $log
    [pscustomobject]@{ ok = $code -eq 0; tail = $tail }
}
function Get-Key($path) { ([IO.Path]::GetFullPath($path) -replace '\\', '/').TrimEnd('/').ToLower() }
function Get-Now { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

$top = Invoke-Git $Repo @('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir')
if (-not $top.ok) { Stop-Join "$Repo isn't a git project." }
$Repo, $common = $top.text -split "`n"
$recordPath = Join-Path $common 'claude-work\joined.json'
$work = Join-Path $Repo '.claude\worktrees\_join'
$record = [ordered]@{}
if (Test-Path $recordPath) { ([IO.File]::ReadAllText($recordPath) | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $record[$_.Name] = $_.Value } }
function Save-Record {
    New-Item -ItemType Directory -Force (Split-Path $recordPath) | Out-Null
    [IO.File]::WriteAllText($recordPath, ([pscustomobject]$record | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
}
function Set-Lane($copy, $status, $note, $commit, $into) { $record[(Get-Key $copy)] = [pscustomobject]@{ status = $status; note = $note; commit = $commit; into = $into; at = Get-Now }; Save-Record }
function Test-In($commit, $head) { $commit -and (Invoke-Git $Repo @('merge-base', '--is-ancestor', $commit, $head)).ok }

if ($Hold) {
    if (-not $Why) { Stop-Join 'say why with -Why.' }
    Set-Lane $Hold 'held' $Why ''
    "HELD  $(Split-Path $Hold -Leaf): $Why (its copy stays)"; exit 0
}
if ($CleanUp) {
    foreach ($key in @($record.Keys | Where-Object { $record[$_].status -eq 'joined' })) {
        if (Test-Path $key) {
            $branch = (Invoke-Git $key @('rev-parse', '--abbrev-ref', 'HEAD')).text
            if ((Invoke-Git $key @('rev-parse', 'HEAD')).text -ne $record[$key].commit) { "KEPT  ${key}: it has commits that were never joined"; continue }
            if (-not (Test-In $record[$key].into 'HEAD')) { "KEPT  ${key}: what was joined from it is no longer in the project"; continue }
            $null = Invoke-Git $Repo @('worktree', 'unlock', $key)
            $gone = Invoke-Git $Repo @('worktree', 'remove', $key)   # no --force: refuses if anything there isn't committed
            if (-not $gone.ok) { "KEPT  ${key}: $($gone.text)"; continue }
            if ($branch -and $branch -ne 'HEAD') { $null = Invoke-Git $Repo @('branch', '-D', $branch) }
        }
        $record.Remove($key); "REMOVED  $(Split-Path $key -Leaf)"
    }
    if (Test-Path $work) { $null = Invoke-Git $Repo @('worktree', 'remove', '--force', $work) }   # only ever holds what this script made
    Save-Record; exit 0
}

$copies = @($Lanes -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if (-not $copies) { Stop-Join 'no lanes given.' }
if (-not $Build) { Stop-Join 'no -Build command given.' }
if (-not $Start) { Stop-Join 'no -Start command given: give a command that starts the built app in its test mode, checks a window really opened, and closes it, or -Start none for a project with nothing to start.' }
if (-not (Invoke-Git $Repo @('symbolic-ref', '-q', 'HEAD')).ok) { Stop-Join "the project folder isn't on a branch." }
$dirty = (Invoke-Git $Repo @('status', '--porcelain')).text -split "`n" | Where-Object { $_ -and $_ -notmatch '\.claude/' }
if ($dirty) { Stop-Join "the project folder has uncommitted changes (another chat's, or a lane wrote outside its copy):`n$($dirty -join "`n")" }

# Everything is merged, built and undone in a copy of its own; the project folder only moves forward at the end, so whatever another chat does there meanwhile is safe.
$began = (Invoke-Git $Repo @('rev-parse', 'HEAD')).text
if (Test-Path $work) {
    $null = Invoke-Git $work @('reset', '--hard', '-q')
    $ready = Invoke-Git $work @('checkout', '-q', '--detach', $began)
    $null = Invoke-Git $work @('clean', '-fdq')              # built files are git-ignored and stay: the next build is quicker
} else { $ready = Invoke-Git $Repo @('worktree', 'add', '-q', '--detach', $work, $began) }
if (-not $ready.ok -or (Invoke-Git $work @('rev-parse', 'HEAD')).text -ne $began) { Stop-Join "couldn't prepare the joining copy $work`: $($ready.text)" }

$bad = 0; $in = @()
foreach ($copy in $copies) {
    $name = Split-Path $copy -Leaf
    $fail = { param($status, $note) $script:bad++; Set-Lane $copy $status $note ''; "$($status.ToUpper())  ${name}: $note" }
    if (-not (Test-Path $copy)) { & $fail 'missing' "no copy at $copy"; continue }
    if ((Invoke-Git $copy @('status', '--porcelain')).text) { & $fail 'uncommitted' 'the lane has to commit its work first'; continue }
    $commit = (Invoke-Git $copy @('rev-parse', 'HEAD')).text
    $was = $record[(Get-Key $copy)]
    if ($was.status -eq 'joined' -and $was.commit -eq $commit -and (Test-In $was.into $began)) { Set-Lane $copy 'joined' $was.note $commit $was.into; "ALREADY IN  ${name}"; continue }
    $before = (Invoke-Git $work @('rev-parse', 'HEAD')).text
    $base = Invoke-Git $work @('merge-base', $before, $commit)
    if (-not $base.ok) { & $fail 'unrelated' "its history doesn't come from this project"; continue }
    $files = @((Invoke-Git $work @('diff', '--name-only', $base.text, $commit)).text -split "`n" | Where-Object { $_ })
    if (-not $files) { & $fail 'empty' 'it changed nothing'; continue }
    $shared = @($files | Where-Object { $_ -match '(^|/)CHANGELOG\.md$' })
    if ((Invoke-Git $work @('diff', '-U0', $base.text, $commit)).text -match '(?m)^\+\s*<(Assembly|File)?Version>') { $shared += 'the version number' }
    if ($shared) { & $fail 'refused' "it changed $($shared -join ' and '), which belongs to the main chat"; continue }

    $title = (Invoke-Git $copy @('log', '-1', '--first-parent', '--no-merges', '--format=%s')).text
    $merge = Invoke-Git $work @('merge', '--squash', $commit)
    if (-not $merge.ok) {
        $clash = (Invoke-Git $work @('diff', '--name-only', '--diff-filter=U')).text -split "`n" -join ', '
        $null = Invoke-Git $work @('reset', '--hard', '-q', $before)
        & $fail 'conflict' "it meets another lane in: $(if ($clash) { $clash } else { $merge.text })"; continue
    }
    $message = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($message, $title)
    $made = Invoke-Git $work @('commit', '-q', '-F', $message); Remove-Item $message
    if (-not $made.ok) { $null = Invoke-Git $work @('reset', '--hard', '-q', $before); & $fail 'empty' "nothing left to commit: $($made.text)"; continue }

    $broke = $null; $retried = ''
    $step = Invoke-Step $Build
    if (-not $step.ok) { $broke = "the project doesn't build with it:`n$($step.tail)" }
    elseif ($Check) {
        $step = Invoke-Step $Check
        if (-not $step.ok) { $step = Invoke-Step $Check; $retried = ' (the check failed once, then passed)' }
        if (-not $step.ok) { $broke = "the check fails with it, twice:`n$($step.tail)" }
    }
    if (-not $broke -and $Start -ne 'none') {
        $step = Invoke-Step $Start
        if (-not $step.ok) { $step = Invoke-Step $Start; $retried += ' (the start failed once, then worked)' }
        if (-not $step.ok) { $broke = "the app doesn't start with it`n$($step.tail)" }
    }
    if ($broke) { $null = Invoke-Git $work @('reset', '--hard', '-q', $before); & $fail 'broken' $broke; continue }
    $in += [pscustomobject]@{ copy = $copy; title = $title; commit = $commit; into = (Invoke-Git $work @('rev-parse', 'HEAD')).text; line = "JOINED  ${name}: $title ($($files.Count) files)$retried" }
}
if ($in) {
    # --ff-only: refuses, changing nothing, if another chat committed here or has changes in the same files
    $move = Invoke-Git $Repo @('merge', '--ff-only', '-q', $in[-1].into)
    if (-not $move.ok) { "STOPPED: the project folder changed while the lanes were being joined, so nothing was put in it. Run this again.`n$($move.text)"; exit 1 }
    foreach ($l in $in) { Set-Lane $l.copy 'joined' $l.title $l.commit $l.into; $l.line }
}
exit [int]($bad -gt 0)
