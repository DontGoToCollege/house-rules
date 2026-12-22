<# Is a swarm worth it for these requests, on this project and this PC, right now?

    Get-SwarmPlan.ps1 -Project <folder> -Lanes S,M,M-sonnet,L [-FiveHourUsed 7 -WeeklyUsed 40]

One entry per lane: S = a small, clear fix; M = a normal fix or small feature; L = a big feature. "-sonnet" when that lane runs on Sonnet.
Minutes per size come from the project's own past subagents (8 or more that edited files), else from FileHub's in Dec 2026.
The usage figures are percentages from the app's usage tool. The answer is SWARM, ONE AT A TIME or ASK, with the numbers behind it. #>
param([Parameter(Mandatory)][string]$Project, [Parameter(Mandatory)][string[]]$Lanes, [double]$FiveHourUsed = -1, [double]$WeeklyUsed = -1)
$ErrorActionPreference = 'Stop'
$worthMinutes = 10; $percentPerMinute = 1                 # worth it: saves at least 10 minutes, and each minute saved costs at most 1% more tokens
$windowUnits = 6                                          # the owner's budget per 5-hour window: six normal fixes
$units = @{ S = 0.5; M = 1; L = 3 }

$list = @($Lanes -split '[,\s]+' | Where-Object { $_ })
foreach ($l in $list) { if ($l -notmatch '^[SML](-sonnet)?$') { throw "Lane '$l' isn't S, M or L (with -sonnet if it runs on Sonnet)." } }
$sizes = @($list | ForEach-Object { $_.Substring(0, 1).ToUpper() })

# Working minutes of one subagent: gaps over 5 minutes (a limit, a sleeping PC, waiting on the owner) count as 5.
function Get-Minutes($file) {
    $last = $null; $sum = 0.0; $edits = $false
    foreach ($line in [IO.File]::ReadLines($file)) {
        if (-not $edits -and $line -match '"name":"(Edit|Write)"') { $edits = $true }
        $m = [regex]::Match($line, '"timestamp":"([^"]+)"')
        if (-not $m.Success) { continue }
        $t = [datetime]::Parse($m.Groups[1].Value, [cultureinfo]::InvariantCulture)
        if ($last) { $sum += [math]::Min(5.0, [math]::Max(0.0, ($t - $last).TotalMinutes)) }
        $last = $t
    }
    if ($edits) { $sum }
}
$minutes = @{ S = 5; M = 14; L = 28 }; $from = 'typical figures (too few past subagents in this project)'
$chats = Join-Path $HOME (".claude\projects\" + ([IO.Path]::GetFullPath($Project).TrimEnd('\') -replace '[^A-Za-z0-9]', '-'))
$files = @(Get-ChildItem "$chats\*\subagents\agent-*.jsonl" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 40)
$past = @($files | ForEach-Object { Get-Minutes $_.FullName } | Sort-Object)
if ($past.Count -ge 8) {
    $at = { param($p) [math]::Max(2.0, [math]::Round($past[[int][math]::Floor($p * ($past.Count - 1))], 1)) }
    $minutes = @{ S = & $at 0.2; M = & $at 0.5; L = & $at 0.85 }; $from = "$($past.Count) past subagents in this project"
}

$room = & (Join-Path $PSScriptRoot '..\..\hooks\pc-room.ps1') -Path $Project | ConvertFrom-Json
$n = $list.Count; $slots = [math]::Min($n, $room.lanes)
$sum = ($sizes | ForEach-Object { $minutes[$_] } | Measure-Object -Sum).Sum
$serial = $sum + 4                                        # one build, smoke launch and release at the end
$swarm = 0
if ($slots -ge 1) {
    $slot = @(0.0) * $slots                               # longest first, each to the lane slot that frees up first
    foreach ($t in ($sizes | ForEach-Object { $minutes[$_] } | Sort-Object -Descending)) {
        $i = [array]::IndexOf($slot, ($slot | Measure-Object -Minimum).Minimum); $slot[$i] += $t
    }
    # 20% slower side by side; 2 to plan, 1.5 per lane to join, build and self-test, 5 for the joint review, 4 to release
    $swarm = 1.2 * ($slot | Measure-Object -Maximum).Maximum + 2 + 1.5 * $n + 5 + 4
}
$saves = $serial - $swarm
$cost = ($list | ForEach-Object { $units[$_.Substring(0, 1).ToUpper()] * $(if ($_ -like '*-sonnet') { 0.5 } else { 1 }) } | Measure-Object -Sum).Sum
# Extra over doing them one after another: the joint review, starting an agent for a small piece the chat would have done itself, joining.
$extraUnits = 0.3 + 0.1 * @($sizes | Where-Object { $_ -eq 'S' }).Count + 0.03 * $n
$extra = $extraUnits / $cost

$why = @()
if ($slots -lt 2) { $verdict = 'ONE AT A TIME'; $why += "this PC has room for $($room.lanes) lane(s) now (held back by $($room.limit))" }
elseif ($n -lt 2) { $verdict = 'ONE AT A TIME'; $why += 'there is only one lane' }
elseif ($saves -lt $worthMinutes) { $verdict = 'ONE AT A TIME'; $why += 'it saves too little time' }
elseif (100 * $extra -gt $percentPerMinute * $saves) { $verdict = 'ONE AT A TIME'; $why += 'the extra tokens are too much for the time saved' }
else { $verdict = 'SWARM'; $why += 'it saves enough time for the extra tokens' }
if ($verdict -eq 'SWARM') {
    $left = $windowUnits * (100 - $FiveHourUsed) / 100
    if ($WeeklyUsed -ge 90) { $verdict = 'ASK'; $why += "the weekly limit is $WeeklyUsed% used, so lanes could stop half-way" }
    if ($FiveHourUsed -ge 0 -and $cost + $extraUnits -gt $left) { $verdict = 'ASK'; $why += "it needs about $([math]::Round($cost + $extraUnits, 1)) fixes' worth of usage and this 5-hour window has about $([math]::Round($left, 1)) left" }
    if ($FiveHourUsed -lt 0 -or $WeeklyUsed -lt 0) { $why += 'usage limits not checked: pass -FiveHourUsed and -WeeklyUsed' }
}
"$verdict : $($why -join '; ')"
"One at a time: about $([math]::Round($serial)) min. Swarm: about $([math]::Round($swarm)) min, $slots at a time. Saves about $([math]::Round($saves)) min for about $([math]::Round(100 * $extra))% more tokens."
"Sizes: S $($minutes.S), M $($minutes.M), L $($minutes.L) min, from $from."
"PC: room for $($room.lanes) lanes (set by $($room.limit)); free: $($room.commitFreeGB) GB memory with page file, $($room.ramFreeGB) GB RAM, $($room.diskFreeGB) GB disk; $($room.threads) threads."
