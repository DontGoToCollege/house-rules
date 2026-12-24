<# Is a swarm worth it for these requests, on this project and this PC, right now, and how many agents should share them?

    Get-SwarmPlan.ps1 -Project <folder> -Lanes S,S,M,S+S,L-sonnet [-FiveHourUsed 7 -WeeklyUsed 40]

One entry per request: S = a small, clear fix; M = a normal fix or small feature; L = a big feature. "-sonnet" when it runs on Sonnet.
"-files" when it moves, replaces or deletes the owner's files (either order: L-files-sonnet). Those never share an agent with other
requests, take extra time for their safety checks, and ship in a release of their own after the others.
"+" ties requests that touch the same code: they always share an agent.
It tries every number of agents the PC has room for, sharing out the requests evenly, and picks the one worth most, counting 1% more
tokens as one minute: another agent is only added when the time it saves beats what it costs.
Minutes and token costs come from the project's own past subagents (8 or more that edited files), else from FileHub's in Dec 2026.
The usage figures are percentages from the app's usage tool. -Room pretends the PC has room for that many agents.
The answer is SWARM or ONE AT A TIME, with the numbers behind it. Usage is only a warning (USAGE: RISK): it never says to wait. #>
param([Parameter(Mandatory)][string]$Project, [Parameter(Mandatory)][string[]]$Lanes, [double]$FiveHourUsed = -1, [double]$WeeklyUsed = -1, [int]$Room = -1)
$ErrorActionPreference = 'Stop'
$worthMinutes = 10; $minutesPerPercent = 1.0    # worth it: saves at least 10 minutes, and 1% more tokens has to buy at least a minute
$windowFixes = 6                                # the owner's budget per 5-hour window: six normal fixes
$review = 0.35; $joining = 0.045                # millions of tokens (as below): the joint review, and the main chat handling one agent's report
# shortcut: the minutes around the agents are measured by hand from five FileHub releases (Dec 2026); re-measure after about five more.
$planning = 2; $joinEach = 1.5                  # minutes: planning the swarm; joining, building and self-testing one agent
$reviewing = 5; $releasing = 4                  # minutes: the joint review; one release
$fileWork = 45                                  # minutes a release with file work took on top (37 to 81 after the last agent, idle time left out)

# One subagent's working minutes and its cost in millions of plain input tokens (cache writes count 2 or 1.25, cache reads 0.1, output 5).
# Gaps over 5 minutes (a limit, a sleeping PC, waiting on the owner) count as 5.
function Get-Past($file) {
    $last = $null; $sum = 0.0; $edits = $false; $use = @{}
    foreach ($line in [IO.File]::ReadLines($file)) {
        if (-not $edits -and $line -match '"name":"(Edit|Write)"') { $edits = $true }
        $m = [regex]::Match($line, '"timestamp":"([^"]+)"')
        if ($m.Success) {
            $t = [datetime]::Parse($m.Groups[1].Value, [cultureinfo]::InvariantCulture)
            if ($last) { $sum += [math]::Min(5.0, [math]::Max(0.0, ($t - $last).TotalMinutes)) }   # 0.0, not 0: whole numbers pick the rounding version
            $last = $t
        }
        $at = $line.IndexOf('"usage":{')
        if ($at -lt 0) { continue }
        $id = [regex]::Match($line, '"id":"(msg_[^"]+)"').Groups[1].Value
        $n = { param($name) $v = [regex]::Match($line.Substring($at), "`"$name`":(\d+)"); if ($v.Success) { [double]$v.Groups[1].Value } else { 0.0 } }
        $written = & $n 'cache_creation_input_tokens'; $hour = & $n 'ephemeral_1h_input_tokens'
        $use[$id] = (& $n 'input_tokens') + 2 * $hour + 1.25 * ($written - $hour) + 0.1 * (& $n 'cache_read_input_tokens') + 5 * (& $n 'output_tokens')
    }
    if ($edits -and $use.Count -ge 4) { [pscustomobject]@{ minutes = $sum; cost = ($use.Values | Measure-Object -Sum).Sum / 1e6 } }
}
$minutes = @{ S = 8.0; M = 14.0; L = 29.0 }; $start = 0.07; $perMinute = 0.086; $from = 'typical figures (too few past subagents in this project)'
$chats = Join-Path $HOME (".claude\projects\" + ([IO.Path]::GetFullPath($Project).TrimEnd('\') -replace '[^A-Za-z0-9]', '-'))
$files = @(Get-ChildItem "$chats\*\subagents\agent-*.jsonl" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 40)
$past = @($files | ForEach-Object { Get-Past $_.FullName } | Sort-Object minutes)
if ($past.Count -ge 8) {
    $at = { param($p) [math]::Max(2.0, [math]::Round($past[[int][math]::Floor($p * ($past.Count - 1))].minutes, 1)) }
    $minutes = @{ S = & $at 0.2; M = & $at 0.5; L = & $at 0.85 }; $from = "$($past.Count) past subagents in this project"
    # Straight line through cost against minutes: what starting one costs, and each minute.
    $mx = ($past | Measure-Object minutes -Average).Average; $my = ($past | Measure-Object cost -Average).Average
    $sxy = 0.0; $sxx = 0.0; foreach ($p in $past) { $sxy += ($p.minutes - $mx) * ($p.cost - $my); $sxx += ($p.minutes - $mx) * ($p.minutes - $mx) }
    if ($sxx -gt 0 -and $sxy -gt 0) { $perMinute = $sxy / $sxx; $start = [math]::Min(0.2, [math]::Max(0.065, $my - $perMinute * $mx)) }   # 0.065: what an agent's first step alone costs
}

# The requests, tied ones together.
$jobs = @(); $number = 0; $alone = 0.0
foreach ($entry in @($Lanes -split '[,\s]+' | Where-Object { $_ })) {
    $job = [pscustomobject]@{ names = @(); minutes = 0.0; sonnet = $entry -like '*-sonnet*'; files = $entry -like '*-files*' }
    foreach ($r in $entry -split '\+') {
        if ($r -notmatch '^[SML](-sonnet|-files)*$') { throw "'$r' isn't S, M or L (with -sonnet if it runs on Sonnet, -files if it moves or deletes the owner's files)." }
        $size = $r.Substring(0, 1).ToUpper(); $number++
        $job.names += "$number$size"; $job.minutes += $minutes[$size]
        # One after another, a small fix is done by the main chat itself; a bigger one starts an agent there too.
        $alone += $(if ($r -like '*-sonnet*') { 0.5 } else { 1.0 }) * ($perMinute * $minutes[$size] + $(if ($size -eq 'S') { 0 } else { $start }))
    }
    $jobs += $job
}
$jobs = @($jobs | Sort-Object minutes -Descending)
$fileJobs = @($jobs | Where-Object files); $quickJobs = @($jobs | Where-Object { -not $_.files })
$mixed = $fileJobs -and $quickJobs
# The safety checks of file work are needed one at a time too, so they alone make a swarm look neither better nor worse.
$serial = ($jobs | Measure-Object minutes -Sum).Sum + $releasing + $(if ($fileJobs) { $fileWork } else { 0 })   # one build, smoke launch and release at the end
# Mixed: the longest of each kind goes first, so both get an agent.
$order = @(if ($mixed) { $quickJobs[0]; $fileJobs[0]; $jobs | Where-Object { $_ -ne $quickJobs[0] -and $_ -ne $fileJobs[0] } } else { $jobs })

$pc = & (Join-Path $PSScriptRoot '..\..\hooks\pc-room.ps1') -Path $Project | ConvertFrom-Json
if ($Room -ge 0) { $pc.lanes = $Room; $pc.limit = '-Room' }

# The requests over $count agents, longest first, each to the least busy agent on the same model. Agents stay within the length of a big
# feature, the longest there are figures for, unless $any. Nothing when it can't be done.
function Get-Split([int]$count, [switch]$any) {
    $agents = @(1..$count | ForEach-Object { [pscustomobject]@{ names = @(); minutes = 0.0; sonnet = $false; files = $false } })
    foreach ($j in $order) {
        $to = $agents | Where-Object { -not $_.names -or ($_.sonnet -eq $j.sonnet -and $_.files -eq $j.files -and ($any -or $_.minutes + $j.minutes -le $minutes.L)) } | Sort-Object minutes | Select-Object -First 1
        if (-not $to) { return }
        $to.names += $j.names; $to.minutes += $j.minutes; $to.sonnet = $j.sonnet; $to.files = $j.files
    }
    $cost = $review; foreach ($a in $agents) { $cost += $joining + $(if ($a.sonnet) { 0.5 } else { 1.0 }) * ($start + $perMinute * $a.minutes) }
    # 20% slower side by side. Mixed: quick pieces are joined, reviewed and released first, then the file ones get all three again.
    $quick = @($agents | Where-Object { -not $_.files }).Count
    $time = 1.2 * ($agents | Measure-Object minutes -Maximum).Maximum + $planning + $joinEach * $count + $reviewing + $releasing
    $first = $null
    if ($mixed) { $first = $time - $joinEach * ($count - $quick); $time += $reviewing + $releasing; $cost += $review }
    if ($fileJobs) { $time += $fileWork }
    $extra = 100 * ($cost - $alone) / $alone
    [pscustomobject]@{ agents = $agents; count = $count; time = $time; first = $first; cost = $cost; saves = $serial - $time; extra = $extra; worth = $serial - $time - $minutesPerPercent * $extra }
}
$most = [math]::Min($jobs.Count, $pc.lanes)
$plans = @(if ($most -ge 2) { 2..$most | ForEach-Object { Get-Split $_ } })
if (-not $plans -and $most -ge 2) { $plans = @(2..$most | ForEach-Object { Get-Split $_ -any }) }
$best = $plans | Sort-Object @{ e = 'worth'; Descending = $true }, count | Select-Object -First 1

$why = @()
if ($pc.lanes -lt 2) { $verdict = 'ONE AT A TIME'; $why += "this PC has room for $($pc.lanes) agent(s) now (held back by $($pc.limit))" }
elseif (-not $best) { $verdict = 'ONE AT A TIME'; $why += 'everything belongs in one agent' }
elseif ($best.saves -lt $worthMinutes) { $verdict = 'ONE AT A TIME'; $why += 'it saves too little time' }
elseif ($best.worth -lt 0) { $verdict = 'ONE AT A TIME'; $why += 'the extra tokens are too much for the time saved' }
else {
    $verdict = 'SWARM'; $why += "$($best.count) agents is the best trade of time for tokens"
}
"$verdict : $($why -join '; ')"
# The owner (2026-12-23) would rather run into the limit and carry on after the reset than wait for one: say the risk, start anyway.
$cost = if ($verdict -eq 'SWARM') { $best.cost } else { $perMinute * $serial }
$adds = [math]::Round(100 * $cost / ($start + $perMinute * $minutes.M) / $windowFixes)
if ($FiveHourUsed -lt 0 -or $WeeklyUsed -lt 0) { 'USAGE: not checked, pass -FiveHourUsed and -WeeklyUsed.' }
else {
    $risks = @(if ($FiveHourUsed + $adds -ge 100) { "it will probably reach the 5-hour limit part-way ($FiveHourUsed% used, this adds about $adds%)" }; if ($WeeklyUsed -ge 90) { "the weekly limit is $WeeklyUsed% used, and that reset can be days away" })
    if ($risks) { "USAGE: RISK, $($risks -join '; '). Tell the owner and start anyway: whatever stops carries on after the reset." } else { "USAGE: fits, $FiveHourUsed% of the 5-hour limit used and this adds about $adds%." }
}
"One at a time: about $([math]::Round($serial)) min."
foreach ($p in $plans) {
    "$($p.count) agents: about $([math]::Round($p.time)) min, saves $([math]::Round($p.saves)), $([math]::Round($p.extra))% more tokens$(if ($p -eq $best) { '  <- best' })"
}
if ($mixed -and $verdict -eq 'SWARM') { "Releases: quick pieces out after about $([math]::Round($best.first)) min, file pieces after about $([math]::Round($best.time))." }
if ($verdict -ne 'ONE AT A TIME') { "Agents (swap requests of the same size so ones near each other share): $(($best.agents | ForEach-Object { $_.names -join '+' }) -join ' | ')" }
"Sizes: S $($minutes.S), M $($minutes.M), L $($minutes.L) min; starting an agent costs as much as $([math]::Round($start / $perMinute, 1)) min of its work. From $from."
"PC: room for $($pc.lanes) agents (set by $($pc.limit)); free: $($pc.commitFreeGB) GB memory with page file, $($pc.ramFreeGB) GB RAM, $($pc.diskFreeGB) GB disk; $($pc.threads) threads."
