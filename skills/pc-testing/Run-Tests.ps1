<# Runs a project's whole test list in one go: one build, then everything the changes since the last release call for, carrying on past
failures, with the checks here and the ones on the test PC side by side. Run it again after the fixes: it repeats only what failed, never
ran, or covers code that changed since it passed. house-rules refuses a release while anything on the list isn't passed.

    Run-Tests.ps1 -Project <folder> -List      what is due, and which changed files no check covers. Runs nothing.
    Run-Tests.ps1 -Project <folder>            runs it (in the background: it can take longer than a command may)
    Run-Tests.ps1 -Project <folder> -Gate      what a release still lacks; house-rules asks this
    -Since <tag>                               compare with another release than the last one, to try the list out

The list is <project>\tools\tests\checks.json. It goes public with the project: no personal paths.

    { "build": "dotnet build src/App -v q -nologo",            once, before anything runs
      "buildTestPC": "dotnet publish src/App -o dist/test",    once, only when a check goes to the test PC
      "checks": [ { "name": "Undo and redo",
                    "covers": ["src/App/Core/History*"],       due when one of these changed (* matches anything, / between folders)
                    "run": "& tools/tests/redo-app.ps1",       PowerShell, from the project's folder; or several commands: ["...", "..."]
                    "where": "here",                           here: two at a time, or testpc: on every test PC this project may have
                                                               (no check may need what an earlier one left)
                    "pass": "REDO: 0 bad",                     a pattern the output must have, besides exit code 0. Optional
                    "general": true,                           says little about any one file ("does it start"): what only this covers
                                                               is still named as not covered. Optional
                    "clean": true,                             freshly wiped test PC before and after it: for one that counts what's there
                                                               or leaves it changed. Optional
                    "minutes": 15 } ] }                        stopped after this long. Optional

The longest checks start first, going by their last run. A project that tests alone gets every free test PC that this PC can feed; when another one waits, it gives
one back between two checks, until they're shared evenly (TestPC.psm1 decides).

Once each is enough. Only a check that failed and now passes with nothing changed has to pass four times in a row: it may be random.
A pass counts until a file the check covers changes, or its scripts in tools\tests (also the ones those name).
Exit code: 0 all passed or nothing due, 1 something failed or never ran, 2 the list couldn't be used. #>
param([Parameter(Mandatory)][string]$Project, [switch]$List, [switch]$Gate, [string]$Since)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

function Read-Git {
    $ErrorActionPreference = 'Continue'   # PowerShell 5.1 turns git's warnings into errors under 'Stop'
    $out = & git -c core.quotePath=false -c core.safecrlf=false -C $root @args 2>$null
    if ($LASTEXITCODE) { throw "git $args failed" }; $out
}
# The project as it is now, uncommitted and new files included, as a git tree. The real index isn't touched.
function Get-Tree {
    $index = "$work\tests-$PID.index"
    try {
        Copy-Item -LiteralPath "$gitDir\index" $index
        $env:GIT_INDEX_FILE = $index
        $null = Read-Git add -A; Read-Git write-tree
    } finally { $env:GIT_INDEX_FILE = $null; Remove-Item $index -ErrorAction SilentlyContinue }
}
# What differs between a tree and now. Notes and a raised version number can't break a check.
$changes = @{}
function Get-Changed([string]$from) {
    if (!$changes.ContainsKey($from)) {
        $changes[$from] = try {
            ,@(Read-Git diff --name-only --no-renames $from $tree | Where-Object { $_ -notmatch '\.md$|(^|/)LICENSE(\.txt)?$' } | Where-Object {
                $lines = @(Read-Git diff -U0 --no-renames $from $tree '--' $_ | Where-Object { $_ -match '^[+-](?!\+\+ |-- )' })
                !$lines -or @($lines | Where-Object { $_ -notmatch '^[+-]\s*(<(Assembly|File)?Version>[\d.]+</(Assembly|File)?Version>|"version"\s*:\s*"[\d.]+",?|<assemblyIdentity version="[\d.]+"[^<>]*/>|(\w+ )*(APP_?)?VERSION\s*=\s*["''][\d.]+["''];?)\s*$' }) })
        } catch { ,@('*') }   # git no longer has that tree: anything may have changed
    }
    $changes[$from]
}
function Test-Covers($covers, [string]$file) { if ($file -eq '*') { return $true }; foreach ($c in $covers) { if ($file -like $c) { return $true } }; $false }
function Get-Covers($check, $was) { @(@($check.covers) + @($was.covers) | Where-Object { $_ } | Select-Object -Unique) }   # covering less doesn't undo what it covered when it ran
function Test-Due($covers) { !$tag -or @(Get-Changed $tag | Where-Object { Test-Covers $covers $_ }).Count -gt 0 }
# The scripts in tools/tests that a check runs, and the ones those name
function Get-Scripts($check) {
    $found = @{}; $texts = New-Object Collections.Queue; $texts.Enqueue("$($check.run)")
    while ($texts.Count) {
        $text = $texts.Dequeue()
        foreach ($f in Get-ChildItem -LiteralPath "$root\tools\tests" -File -Recurse | Where-Object { $_.Name -ne 'checks.json' -and $_.Extension -ne '.md' -and $_.Length -lt 1MB }) {
            if ($found[$f.Name] -or $text -notmatch "(?<![\w-])$([regex]::Escape($f.Name))") { continue }   # lib.ps1 isn't my-lib.ps1
            $found[$f.Name] = $true; $texts.Enqueue([IO.File]::ReadAllText($f.FullName))
        }
    }
    $found
}
# Has the code it covers, or one of its scripts, changed since that run?
function Test-Stale($check, $was) {
    if ("$($was.run)" -cne "$($check.run)" -or "$($was.pass)" -cne "$($check.pass)") { return $true }
    $covers = Get-Covers $check $was; $changed = @(Get-Changed $was.tree)
    if (@($changed | Where-Object { Test-Covers $covers $_ }).Count) { return $true }
    $tests = @($changed -like 'tools/tests/*'); if (!$tests) { return $false }
    $scripts = Get-Scripts $check; @($tests | Where-Object { $scripts[($_ -split '/')[-1]] }).Count -gt 0
}
# written beside it and swapped in: a run cut short leaves the old one, never half a file
function Save-Done {
    [IO.File]::WriteAllText("$donePath.new", ([pscustomobject]@{ tag = $tag; checks = [pscustomobject]$done } | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
    Move-Item -LiteralPath "$donePath.new" $donePath -Force
}
function Set-Done($check, [string]$status, [string]$why, [int]$seconds) {
    if ($status -eq 'passed') { $took[$check.name] = $seconds; [IO.File]::WriteAllText($tookPath, ([pscustomobject]$took | ConvertTo-Json), (New-Object Text.UTF8Encoding $false)) }
    $done[$check.name] = [pscustomobject]@{ status = $status; why = $why; seconds = $seconds; tree = $tree; run = $check.run; pass = $check.pass; covers = (Get-Covers $check $done[$check.name]) }; Save-Done
}
function Say([string]$text) { [Console]::Out.WriteLine($text); [Console]::Out.Flush() }

# --- one step in a PowerShell of its own ---
function Start-Step([string]$name, [string[]]$commands, [double]$minutes, [string]$owner) {
    $log = Join-Path $logs (($name -replace '[^\w -]', '_') + '.log')
    $text = "`$ProgressPreference = 'SilentlyContinue'; try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding `$false } catch { }; `$global:LASTEXITCODE = 0"
    foreach ($c in $commands) { $text += "`n$c`nif (`$LASTEXITCODE) { exit `$LASTEXITCODE } elseif (-not `$?) { exit 1 }" }   # the first that fails ends it
    $env:CLAUDE_CODE_SESSION_ID = if ($owner) { $owner } else { $session }; $env:TESTPC_VM = $null
    $p = Start-Process powershell.exe -NoNewWindow -PassThru -WorkingDirectory $root -RedirectStandardOutput $log -RedirectStandardError "$log.err" -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($text)))
    [void]$p.Handle   # without it the exit code is lost
    $step = [pscustomobject]@{ name = $name; process = $p; log = $log; minutes = $minutes; clock = [Diagnostics.Stopwatch]::StartNew() }
    [void]$running.Add($step); $step
}
function Stop-Step($step) { if (!$step.process.HasExited) { $ErrorActionPreference = 'Continue'; & "$env:SystemRoot\System32\taskkill.exe" /PID $step.process.Id /T /F *> $null; [void]$step.process.WaitForExit(10000) } }
# a program the check left behind may still hold its log
function Read-Log([string]$path) { $f = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite,Delete'); $r = New-Object IO.StreamReader $f; try { $r.ReadToEnd() } finally { $r.Dispose() } }
# nothing while it runs; then ok, why not, and its output
function Get-Result($step, [string]$pass) {
    $late = !$step.process.HasExited -and $step.clock.Elapsed.TotalMinutes -gt $step.minutes
    if ($late) { Stop-Step $step } elseif (!$step.process.HasExited) { return }
    [void]$step.process.WaitForExit(5000); $running.Remove($step)
    $err = Read-Log "$($step.log).err"
    # PowerShell writes its errors as XML when nobody watches: only their text
    if ($err -match '^#< CLIXML') { $err = [Net.WebUtility]::HtmlDecode((([regex]::Matches($err, '<S S="Error">(.*?)</S>') | ForEach-Object { $_.Groups[1].Value }) -join '')) -replace '_x000D_|_x001B_\[[\d;]*m' -replace '_x000A_', "`n" }
    $out = "$(Read-Log $step.log)`n$err"
    $code = $step.process.ExitCode
    $why = if ($late) { "stopped after $($step.minutes) minutes" } elseif ($code) { "exit code $code" } elseif ($pass -and $out -notmatch $pass) { "its output has no '$pass'" }
    [pscustomobject]@{ ok = !$why; why = $why; tail = (($out -split "`r?`n" | Where-Object { $_ -match '\S' } | Select-Object -Last 8) -join "`n") }
}
function Wait-Step($step) { while (!($r = Get-Result $step '')) { Start-Sleep -Milliseconds 100 }; $r }

try {
    $root = $Project; $root = [IO.Path]::GetFullPath("$(Read-Git rev-parse --show-toplevel)")
    $listPath = "$root\tools\tests\checks.json"
    if (!(Test-Path -LiteralPath $listPath)) {
        if ($Gate -and !(Read-Git tag --merged HEAD --sort=-creatordate | Select-Object -First 1 | ForEach-Object { Read-Git ls-tree --name-only $_ '--' tools/tests/checks.json })) { exit 0 }
        if ($Gate) { Say 'The test list tools/tests/checks.json is gone; the last release had it. Put it back.'; exit 1 }
        throw "there is no $listPath (its layout is at the top of this script)"
    }
    $gitDir, $common = Read-Git rev-parse --path-format=absolute --git-dir --git-common-dir
    if ($gitDir -ne $common) { throw 'this is an agent''s own copy. The list runs once, on the joined project.' }
    $work = "$common\claude-work"; $logs = "$work\test-logs"; $donePath = "$work\tests-done.json"
    $null = New-Item -ItemType Directory -Force $logs

    $file = [IO.File]::ReadAllText($listPath) | ConvertFrom-Json
    $checks = @($file.checks | Where-Object { $_ })
    foreach ($c in $checks) {
        if (!$c.name -or !$c.run -or !$c.covers) { throw "a check in checks.json needs ""name"", ""covers"" and ""run"": $($c | ConvertTo-Json -Compress)" }
        if ($c.where -notin 'here', 'testpc') { throw "$($c.name): ""where"" is here or testpc" }
    }
    $twice = $checks | Group-Object name | Where-Object Count -gt 1
    if ($twice) { throw "two checks are called $($twice[0].Name)" }

    $tree = Get-Tree
    # A tag on exactly this code is the release being made, or just made: compare with the one before.
    $tag = if ($Since) { $Since } else { Read-Git tag --merged HEAD --sort=-creatordate | Where-Object { (Read-Git rev-parse "$_^{tree}") -ne $tree } | Select-Object -First 1 }
    $done = [ordered]@{}   # what ran since that release
    if (Test-Path $donePath) { $old = try { [IO.File]::ReadAllText($donePath) | ConvertFrom-Json } catch { }; if ($old -and "$($old.tag)" -eq "$tag") { $old.checks.PSObject.Properties | ForEach-Object { $done[$_.Name] = $_.Value } } }

    # Once testing has started, a check can't be got rid of by deleting it or by covering less.
    $session = $env:CLAUDE_CODE_SESSION_ID
    $gone = @($done.Keys | Where-Object { $_ -notin $checks.name -and (Test-Due $done[$_].covers) })
    $due = @($checks | Where-Object { (Test-Due $_.covers) -or ($done.Contains($_.name) -and (Test-Due (Get-Covers $_ $done[$_.name]))) })
    $todo = @($due | Where-Object { $was = $done[$_.name]; !$was -or $was.status -ne 'passed' -or (Test-Stale $_ $was) })
    $bare = @(if ($tag) { Get-Changed $tag | Where-Object { $f = $_; $f -notmatch '^(tools/tests|\.claude)/|(^|/)\.git' -and !($checks | Where-Object { !$_.general -and (Test-Covers $_.covers $f) }) } })

    function Get-Why($c) { $was = $done[$c.name]; if (!$was -or $was.status -eq 'never ran') { "never ran$(if ($was.why) { ": $($was.why)" })" } elseif ($was.status -eq 'failed') { "failed: $($was.why)" } else { 'the code it covers, or its script, changed since it passed' } }
    function Write-Extra {
        if ($gone) { Say "TAKEN OFF THE LIST after testing started: $($gone -join ', '). Put them back." }
        if ($bare) { Say "NO CHECK COVERS $($bare.Count) changed file(s): $(($bare | Select-Object -First 12) -join ', ')$(if ($bare.Count -gt 12) { ', ...' })" }
    }
    if ($List -or $Gate) {
        foreach ($c in $todo) { Say "$(if ($Gate) { 'NOT PASSED' } else { 'DUE' })  $($c.name) ($($c.where)): $(Get-Why $c)" }
        Say "$($due.Count - $todo.Count) of $($due.Count) checks passed that the changes since $(if ($tag) { $tag } else { 'the start' }) call for."
        Write-Extra
        exit [int]($Gate -and ($todo -or $gone))
    }

    # --- the run ---
    $turn = New-Object Threading.Mutex $false, "Local\ClaudeTests-$($root.ToLower() -replace '\W', '_')"
    try { $mine = $turn.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mine = $true }
    if (!$mine) { throw 'the list is already running for this project' }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $running = New-Object Collections.ArrayList
    $here = New-Object Collections.Queue; $there = New-Object Collections.Queue
    $times = @{}; $tails = @{}; $said = 0
    # Longest first, so none is left running alone at the end. One that never ran counts as its time limit.
    $took = [ordered]@{}; $tookPath = "$work\test-seconds.json"   # kept from release to release
    if (Test-Path $tookPath) { try { ([IO.File]::ReadAllText($tookPath) | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $took[$_.Name] = $_.Value } } catch { } }
    $todo = @($todo | Sort-Object { -$(if ($took.Contains($_.name)) { $took[$_.name] } elseif ($_.minutes) { 60 * $_.minutes } else { 900 }) })
    foreach ($c in $todo) {
        $was = $done[$c.name]
        $times[$c.name] = if ($was.status -eq 'failed' -and !(Test-Stale $c $was)) { 4 } else { 1 }
        if ($c.where -eq 'here') { $here.Enqueue($c) } else { $there.Enqueue($c) }
    }
    # On the list from here on. One that failed keeps saying so until it has run again.
    foreach ($c in $todo) { if ($done[$c.name].status -ne 'failed') { Set-Done $c 'never ran' '' 0 } }
    Say "$($todo.Count) checks to run ($($here.Count) here, $($there.Count) on the test PC), $($due.Count - $todo.Count) already passed."

    # Each test PC is borrowed under a name of its own: a chat that has one keeps it, and a run that was cut off gets its own back.
    $module = $(if ($env:TESTPC_MODULE) { $env:TESTPC_MODULE } else { 'G:', 'C:' | ForEach-Object { "$_\TestPC\TestPC.psm1" } }) | Where-Object { Test-Path $_ } | Select-Object -First 1   # the variable: for the self-check
    $who = (Split-Path $root -Leaf) -replace '\W', '-'
    $ours = "tests-$who-$('{0:x8}' -f $root.ToLower().GetHashCode())-"   # two folders of the same name don't share
    $project = (Split-Path $root -Leaf) -replace "'", "''"
    $load = "Import-Module '$module' -WarningAction SilentlyContinue"
    function Get-Borrow([int]$wait) { "$load; Exit-TestPC; Enter-TestPC '$who test list' -WaitMinutes $wait -Project '$project' -ErrorAction Stop" }
    function New-Pc([int]$n, [int]$wait) { [pscustomobject]@{ n = $n; owner = "$ours$n"; wait = $wait; step = $null; doing = ''; next = $null; free = $false; used = $false; dirty = $false } }
    $pcs = @()
    function Skip-There([string]$why) { while ($there.Count) { $c = $there.Dequeue(); if ($done[$c.name].status -ne 'failed') { Set-Done $c 'never ran' $why 0 }; Say "NEVER RAN  $($c.name): $why" } }
    function Start-Check($a) { $c = $a.check; $a.step = Start-Step $c.name $c.run $(if ($c.minutes) { $c.minutes } else { 15 }) $a.pc.owner }
    function Start-Pc($pc, [string]$doing, [string]$command, [double]$minutes) { $pc.free = $false; $pc.doing = $doing; $pc.step = Start-Step "$doing test PC $($pc.n)" $command $minutes $pc.owner }
    function Start-Clean($a) { $a.pc.next = $a; Start-Pc $a.pc 'wipe' "$load; Enter-TestPC '$who test list' -WaitMinutes 60 -Project '$project' -ErrorAction Stop" 70 }   # wipes the one it has; a script may have given it back
    function New-Check($c, $pc) { $a = [pscustomobject]@{ check = $c; pc = $pc; step = $null; passed = 0; seconds = 0 }; if (!$pc) { Start-Check $a } elseif ($pc.dirty -or ($c.clean -and $pc.used)) { Start-Clean $a } else { Start-Check $a }; if ($pc) { $pc.free = $false; $pc.used = $true; $pc.dirty = [bool]$c.clean }; $a }
    # a borrow older than 2 hours counts as forgotten: this one isn't
    function Update-Borrow { foreach ($lock in Get-ChildItem (Split-Path $module) -Filter in-use*.txt) { if (@(Get-Content $lock.FullName -ErrorAction SilentlyContinue)[1] -in $pcs.owner) { try { $lock.LastWriteTime = Get-Date } catch { } } } }
    function Test-Held($pc) { @(Get-ChildItem (Split-Path $module) -Filter in-use*.txt | Where-Object { @(Get-Content $_.FullName -ErrorAction SilentlyContinue)[1] -eq $pc.owner }).Count -gt 0 }
    # everything this list still holds, also what a killed run left; none of it is in use: one run per project at a time
    function Clear-Borrows {
        foreach ($lock in Get-ChildItem (Split-Path $module) -Filter in-use*.txt) {
            $owner = @(Get-Content $lock.FullName -ErrorAction SilentlyContinue)[1]
            if ("$owner".StartsWith($ours)) { $r = Wait-Step (Start-Step "return $($lock.BaseName)" "$load; Exit-TestPC" 5 $owner); if (!$r.ok) { Say "A test PC wasn't given back ($($r.why)): $($r.tail)" } }
        }
    }

    try {
        if ($todo -and $file.build) {
            $r = Wait-Step (Start-Step 'build' $file.build 15)
            if (!$r.ok) { Say "The build failed ($($r.why)), so nothing ran:`n$($r.tail)"; exit 1 }
            Say 'build done'
        }
        # The test PC's own build and the wait for a free one don't hold up the checks here.
        $pcBuild = $null
        if ($there.Count) {
            if (!$module) { Skip-There 'there is no test PC on this computer' }
            elseif (!(Import-Module $module -PassThru -WarningAction SilentlyContinue).ExportedFunctions['Test-GiveBack']) { Skip-There "$module is old: copy the one in claude-rules\test-pc over it" }
            else { Clear-Borrows }
            if (!$there.Count) { }
            elseif ($file.buildTestPC) { $pcBuild = Start-Step 'buildTestPC' $file.buildTestPC 15 }
            else { $pcs = @(New-Pc 1 60) }
        }
        $active = @(); $look = [DateTime]::MinValue
        while ($active -or $here.Count -or $there.Count -or $pcs) {
            if ($pcBuild -and ($r = Get-Result $pcBuild '')) {
                $pcBuild = $null
                if ($r.ok) { Say 'buildTestPC done'; $pcs = @(New-Pc 1 60) } else { Skip-There "its build failed ($($r.why)): $($r.tail -replace '\s*\n\s*', ' | ')" }
            }
            foreach ($pc in $pcs) {
                if ($pc.step -and $pc.doing -eq 'borrow' -and !$there.Count) { Stop-Step $pc.step; $running.Remove($pc.step); $pc.step = $null; $pc.free = $true }   # nothing left to borrow it for
                elseif ($pc.step) {
                    if (!($r = Get-Result $pc.step '')) { continue }
                    $pc.step = $null; $again = $pc.next; $pc.next = $null
                    if ($pc.doing -eq 'return') { $pcs = @($pcs | Where-Object { $_ -ne $pc }); if (!$r.ok) { Say "Test PC $($pc.n) wasn't given back ($($r.why)): $($r.tail)" } }
                    elseif (!$r.ok) {
                        $pcs = @($pcs | Where-Object { $_ -ne $pc })
                        $why = "no test PC ($($r.why)): $($r.tail -replace '\s*\n\s*', ' | ')"
                        if ($again) { $active = @($active | Where-Object { $_ -ne $again }); Set-Done $again.check 'never ran' $why $again.seconds; Say "NEVER RAN  $($again.check.name): $why" }
                        $look = [DateTime]::UtcNow.AddSeconds(60)
                        if ($pc.wait -and !$pcs) { Skip-There $why }   # an extra one that someone else was quicker for is no loss
                    }
                    elseif ($again) { Start-Check $again }
                    else { $pc.free = $true }
                }
                elseif ($pc.free) {
                    # Between two checks: nothing left for it, or another project waits and has fewer. The last one stays while there's work.
                    $giving = @($pcs | Where-Object doing -eq 'return').Count
                    if (!$there.Count -or ($pcs.Count -gt 1 -and !$giving -and (Test-GiveBack $project))) { if ($there.Count) { Say 'gives a test PC to another project' }; Start-Pc $pc 'return' "$load; Exit-TestPC" 5 }
                    elseif (!(Test-Held $pc)) { $pc.free = $false; $pc.used = $false; $pc.dirty = $false }   # a script gave it back by itself
                    else { Update-Borrow; $active += New-Check $there.Dequeue() $pc }
                }
                elseif (!($active | Where-Object { $_.pc -eq $pc })) { if ($there.Count) { Start-Pc $pc 'borrow' (Get-Borrow $pc.wait) 70 } else { $pc.free = $true } }
            }
            if ($there.Count -and !$pcBuild) {
                if (!$pcs) { $pcs = @(New-Pc 1 60) }
                elseif ([DateTime]::UtcNow -gt $look -and !@($pcs | Where-Object { $_.free -or $_.doing -eq 'return' -or ($_.doing -eq 'borrow' -and $_.step) }).Count) {
                    $look = [DateTime]::UtcNow.AddSeconds(10)
                    if ($(try { Test-TestPCFree $project } catch { $false })) { $pcs += New-Pc $(1..9 | Where-Object { $_ -notin $pcs.n } | Select-Object -First 1) 0 }
                }
            }
            while ($here.Count -and @($active | Where-Object { !$_.pc }).Count -lt 2) { $active += New-Check $here.Dequeue() $null }
            foreach ($a in $active | Where-Object step) {
                $c = $a.check
                if (!($r = Get-Result $a.step $c.pass)) { continue }
                $a.seconds += [int]$a.step.clock.Elapsed.TotalSeconds; $a.step = $null
                if ($r.ok) { $a.passed++ }
                if ($r.ok -and $a.passed -lt $times[$c.name]) {
                    # each try on the test PC starts clean, as the first did
                    if ($a.pc) { Start-Clean $a } else { Start-Check $a }
                    continue
                }
                $active = @($active | Where-Object { $_ -ne $a })
                if ($r.ok) { Set-Done $c 'passed' $(if ($a.passed -gt 1) { "it failed once before with nothing changed, then passed $($a.passed) times" }) $a.seconds; Say "PASSED  $($c.name) ($($a.seconds) s)" }
                else { $tails[$c.name] = $r.tail; $why = if ($a.passed) { "$($r.why), after $($a.passed) passes: it fails now and then" } else { $r.why }; Set-Done $c 'failed' $why $a.seconds; Say "FAILED  $($c.name) ($($a.seconds) s): $why" }
                # a failure can leave the test PC in any state: the next check gets a clean one
                if ($a.pc) { $a.pc.free = $true; if (!$r.ok) { $a.pc.dirty = $true } }
            }
            if ($clock.Elapsed.TotalMinutes -ge $said + 2) { $said = [int]$clock.Elapsed.TotalMinutes; if ($pcs) { Update-Borrow }; Say "... $said min, running: $(@($running | ForEach-Object name) -join ', ')" }
            Start-Sleep -Milliseconds 200
        }
    }
    finally {
        foreach ($s in @($running)) { Stop-Step $s }
        $running.Clear()
        if ($module) { Clear-Borrows }
        $env:CLAUDE_CODE_SESSION_ID = $session; $turn.ReleaseMutex()
    }

    # --- the report: failed first, then never ran, then passed ---
    Say "`n--- $([math]::Round($clock.Elapsed.TotalMinutes, 1)) minutes ---"
    foreach ($s in 'failed', 'never ran') { foreach ($c in $due | Where-Object { $done[$_.name].status -eq $s }) {
        Say "$($s.ToUpper())  $($c.name)$(if ($done[$c.name].why) { ": $($done[$c.name].why)" })"
        if ($tails[$c.name]) { Say (($tails[$c.name] -split "`n" | ForEach-Object { "    $_" }) -join "`n"); Say "    all of it: $(Join-Path $logs (($c.name -replace '[^\w -]', '_') + '.log'))" }
    } }
    $good = @($due | Where-Object { $done[$_.name].status -eq 'passed' })
    Say "PASSED  $($good.Count) of $($due.Count)$(if ($good) { ": $($good.name -join ', ')" })"
    foreach ($c in $good | Where-Object { $done[$_.name].why }) { Say "    $($c.name): $($done[$c.name].why)" }
    Write-Extra
    exit [int]($good.Count -lt $due.Count -or $gone.Count -gt 0)
} catch { Say "The test list couldn't be used: $($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))"; exit 2 }
