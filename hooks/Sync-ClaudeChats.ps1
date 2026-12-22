<#
Syncs Claude Code chats (~\.claude\projects) with the private repo DontGoToCollege/claude-chats, so `claude --resume`
in a project folder lists that project's chats from every computer. house-rules runs it in the background when a chat
starts and after each reply; Get-ClaudeRules.ps1 runs it at sign-in. It never asks anything and does nothing offline.
- Chats are stored by their folder relative to Projects (Perch\, and _root\ for Projects itself), and each computer
  maps them back to its own Projects folder, wherever that is. Chats from folders outside Projects stay on their
  computer, and so does every memory folder (memory is per computer).
- Transcripts only grow, so when both sides have a file the larger one wins. No chat is ever deleted on either side.
- Project handoffs (<Project>\.claude\handoffs, done\ included) travel too, in _handoffs\<Project>. The newer copy wins,
  one resumed anywhere moves to done\ everywhere, and no project folder is created for them.
- The repo holds one commit, the current snapshot, replaced on each push: no history piles up.
Last result: ~\.claude\claude-chats.log
#>
param(
    [string]$Projects = (Join-Path $HOME 'Music\Claude\Projects'),
    [string]$Chats = (Join-Path $HOME '.claude\projects'),
    [string]$Repo = (Join-Path $HOME '.claude\claude-chats'),
    [string]$Remote = 'https://github.com/DontGoToCollege/claude-chats.git'
)
$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'   # runs hidden: never wait on a sign-in prompt
$env:GCM_INTERACTIVE = 'never'
$MaxBytes = 95MB  # shortcut: GitHub refuses files over 100 MB, so a bigger chat stays local; move to Git LFS if that happens
$prefix = $Projects.TrimEnd('\', '/') -replace '[^A-Za-z0-9]', '-'  # Claude names a chat folder after its path this way

function Invoke-Git { $out = & git.exe -C $Repo @args 2>$null; $script:ok = $LASTEXITCODE -eq 0; $out }
function Get-PackKb { $line = Invoke-Git count-objects -v | Where-Object { $_ -like 'size-pack:*' } | Select-Object -First 1; [long]("$line" -replace '\D') }
function Copy-Chat($from, $to) {
    New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
    [IO.File]::Copy($from, $to, $true)
}

# Handoffs hold paths and notes that must never go public: none is written into a repo that doesn't ignore them.
function Test-HandoffsIgnored($project) {
    if (-not (Test-Path -LiteralPath "$project\.git")) { return $true }
    & git.exe -C $project check-ignore -q .claude/handoffs/x.md 2>$null
    if (-not $LASTEXITCODE) { return $true }
    $exclude = "$(& git.exe -C $project rev-parse --git-path info/exclude 2>$null)"  # this clone only, nothing tracked changes
    if (-not $exclude) { return $false }
    if (-not [IO.Path]::IsPathRooted($exclude)) { $exclude = Join-Path $project $exclude }
    try { New-Item -ItemType Directory -Force (Split-Path $exclude) | Out-Null; [IO.File]::AppendAllText($exclude, "`n.claude/handoffs/`n") } catch { return $false }
    & git.exe -C $project check-ignore -q .claude/handoffs/x.md 2>$null
    -not $LASTEXITCODE
}

# <Project>\.claude\handoffs travels in the repo's _handoffs\<Project>, apart from the chat folders. Handoffs get
# edited (so the newer copy wins, not the larger) and move to done\ when resumed (so done on one side is done on all).
function Sync-Handoffs($times) {
    $root = Join-Path $Repo '_handoffs'
    $names = @{}
    foreach ($d in Get-ChildItem -LiteralPath $Projects -Directory -ErrorAction SilentlyContinue) {
        if (Test-Path -LiteralPath (Join-Path $d.FullName '.claude\handoffs')) { $names[$d.Name] = $true }
    }
    foreach ($d in Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue) { $names[$d.Name] = $true }
    $pulled = 0; $sent = 0
    foreach ($name in @($names.Keys)) {
        $project = Join-Path $Projects $name
        $here = Test-Path -LiteralPath $project  # a project this computer doesn't have waits in the repo
        $repoDir = Join-Path $root $name
        $localDir = Join-Path $project '.claude\handoffs'
        $sides = @($repoDir); if ($here) { $sides += $localDir }
        # git keeps no file times: put the recorded ones back, so newer can be told from older.
        foreach ($f in Get-ChildItem -LiteralPath $repoDir -Recurse -File -Force -ErrorAction SilentlyContinue) {
            $t = $times["_handoffs/$name/$($f.FullName.Substring($repoDir.Length + 1) -replace '\\', '/')"]
            if ($t) { $f.LastWriteTimeUtc = [datetime]::new($t, 'Utc') }
        }
        $done = foreach ($side in $sides) { Get-ChildItem -LiteralPath (Join-Path $side 'done') -File -Force -ErrorAction SilentlyContinue | ForEach-Object Name }
        foreach ($side in $sides) {
            foreach ($n in $done) {
                $open = Join-Path $side $n; $to = Join-Path $side "done\$n"
                if (-not (Test-Path -LiteralPath $open -PathType Leaf)) { continue }
                try {
                    if (-not (Test-Path -LiteralPath $to) -or (Get-Item -LiteralPath $open).LastWriteTimeUtc -gt (Get-Item -LiteralPath $to).LastWriteTimeUtc) {
                        New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
                        Move-Item -LiteralPath $open $to -Force -ErrorAction Stop
                    } else { Remove-Item -LiteralPath $open -Force -ErrorAction Stop }  # an older copy of the done one
                } catch { }
            }
        }
        $files = @{}
        foreach ($side in $sides) {
            foreach ($f in Get-ChildItem -LiteralPath $side -Recurse -File -Force -ErrorAction SilentlyContinue) { $files[$f.FullName.Substring($side.Length + 1)] = $true }
        }
        $safe = $null
        foreach ($rel in $files.Keys) {
            $mine = Join-Path $localDir $rel; $theirs = Join-Path $repoDir $rel
            try {
                if ($here) {
                    $l = Get-Item -LiteralPath $mine -Force -ErrorAction SilentlyContinue
                    $r = Get-Item -LiteralPath $theirs -Force -ErrorAction SilentlyContinue
                    $differ = -not $l -or -not $r -or (Get-FileHash -LiteralPath $mine).Hash -ne (Get-FileHash -LiteralPath $theirs).Hash
                    if ($l -and (-not $r -or ($differ -and $l.LastWriteTimeUtc -gt $r.LastWriteTimeUtc))) {
                        Copy-Chat $mine $theirs
                        $sent++
                    } elseif ($differ) {
                        if ($null -eq $safe) { $safe = Test-HandoffsIgnored $project }
                        if ($safe) { Copy-Chat $theirs $mine; $pulled++ }
                    }
                }
                $times["_handoffs/$name/$($rel -replace '\\', '/')"] = (Get-Item -LiteralPath $theirs -Force -ErrorAction Stop).LastWriteTimeUtc.Ticks
            } catch { }
        }
    }
    $pulled; $sent
}

function Sync-Once {
    if (-not (Test-Path "$Repo\.git")) {
        & git.exe clone -q --depth 1 $Remote $Repo 2>$null
        if ($LASTEXITCODE) { return 'offline (or no access to the repo)' }
        Invoke-Git config core.autocrlf false | Out-Null  # sizes decide the merge, so files must stay byte for byte
        Invoke-Git config core.longpaths true | Out-Null
        Invoke-Git config gc.auto 0 | Out-Null
    }
    $head = Invoke-Git ls-remote origin refs/heads/main
    if (-not $ok) { return 'offline' }
    $remoteSha = ''
    if ($head) {
        Invoke-Git fetch -q --depth 1 origin main | Out-Null
        if (-not $ok) { return 'offline' }
        $remoteSha = Invoke-Git rev-parse FETCH_HEAD
        Invoke-Git reset -q --hard FETCH_HEAD | Out-Null
    }
    $attributes = Join-Path $Repo '.gitattributes'
    if (-not (Test-Path $attributes)) { [IO.File]::WriteAllText($attributes, "* -text`n") }

    # When each chat file last changed, so a copied chat keeps its place in the resume list.
    $manifest = Join-Path $Repo '_mtimes.tsv'
    $times = @{}
    if (Test-Path $manifest) { foreach ($line in [IO.File]::ReadAllLines($manifest)) { $k, $v = $line -split "`t"; if ($v) { $times[$k] = [long]$v } } }

    # Repo folder -> this computer's chat folder.
    $pairs = @{}
    foreach ($d in Get-ChildItem -LiteralPath $Chats -Directory -ErrorAction SilentlyContinue) {
        if ($d.Name -eq $prefix) { $pairs['_root'] = $d.FullName }
        elseif ($d.Name.StartsWith("$prefix-", [StringComparison]::OrdinalIgnoreCase)) { $pairs[$d.Name.Substring($prefix.Length + 1)] = $d.FullName }
    }
    foreach ($d in Get-ChildItem -LiteralPath $Repo -Directory -Force | Where-Object Name -ne '.git') {
        if (-not $pairs.ContainsKey($d.Name)) { $pairs[$d.Name] = Join-Path $Chats $(if ($d.Name -eq '_root') { $prefix } else { "$prefix-$($d.Name)" }) }
    }
    $pairs.Remove('_handoffs')  # not chats (0.8.0 and older copied it into a chat folder: leave that behind)

    $pulled, $sent = Sync-Handoffs $times
    foreach ($key in @($pairs.Keys)) {
        $localDir = $pairs[$key]; $repoDir = Join-Path $Repo $key
        $files = @{}
        foreach ($side in $localDir, $repoDir) {
            if (-not (Test-Path -LiteralPath $side)) { continue }
            foreach ($f in Get-ChildItem -LiteralPath $side -Recurse -File -Force) {
                $rel = $f.FullName.Substring($side.Length + 1)
                if ($rel -notmatch '^memory\\') { $files[$rel] = $true }
            }
        }
        foreach ($rel in $files.Keys) {
            $l = Get-Item -LiteralPath (Join-Path $localDir $rel) -Force -ErrorAction SilentlyContinue
            $r = Get-Item -LiteralPath (Join-Path $repoDir $rel) -Force -ErrorAction SilentlyContinue
            $tkey = "$key/$($rel -replace '\\', '/')"
            try {
                if ($l -and $l.Length -le $MaxBytes -and (-not $r -or $l.Length -gt $r.Length)) {
                    Copy-Chat $l.FullName (Join-Path $repoDir $rel)
                    $times[$tkey] = $l.LastWriteTimeUtc.Ticks
                    $sent++
                } elseif ($r -and (-not $l -or $r.Length -gt $l.Length)) {
                    $to = Join-Path $localDir $rel
                    Copy-Chat $r.FullName $to
                    if ($times[$tkey]) { [IO.File]::SetLastWriteTimeUtc($to, [datetime]::new($times[$tkey], 'Utc')) }
                    $pulled++
                }
            } catch { }  # a file in use is picked up next time
        }
    }
    [IO.File]::WriteAllLines($manifest, [string[]]($times.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)`t$($_.Value)" }))

    Invoke-Git add -A | Out-Null
    if ($remoteSha) { Invoke-Git diff --cached --quiet | Out-Null; if ($ok) { return "pulled $pulled, nothing to send" } }
    $tree = Invoke-Git write-tree
    $commit = Invoke-Git commit-tree $tree -m 'Chats snapshot'
    if (-not $commit) { return 'could not commit (is git user.name/user.email set?)' }
    # The lease fails if another computer pushed since the fetch; then fetch and merge again.
    Invoke-Git push -q "--force-with-lease=refs/heads/main:$remoteSha" origin "$($commit):refs/heads/main" | Out-Null
    if (-not $ok) { $script:retry = $true; return 'push refused, retrying' }
    Invoke-Git update-ref refs/heads/main $commit | Out-Null
    Invoke-Git update-ref refs/remotes/origin/main $commit | Out-Null

    # Replaced snapshots pile up in the local .git: clean up once it doubles.
    $mark = Join-Path $Repo '.git\claude-chats-gc'
    $last = if (Test-Path $mark) { [long][IO.File]::ReadAllText($mark) } else { 0 }
    if ((Get-PackKb) -gt 2 * $last + 10240) {
        Invoke-Git -c gc.reflogExpire=now -c gc.reflogExpireUnreachable=now gc -q --prune=now | Out-Null
        [IO.File]::WriteAllText($mark, [string](Get-PackKb))
    }
    "pulled $pulled, sent $sent"
}

# One sync at a time; a request that arrives meanwhile makes the running one go round again.
New-Item -ItemType Directory -Force (Split-Path $Repo) | Out-Null
$again = "$Repo.again"
try { $lock = [IO.File]::Open("$Repo.lock", 'OpenOrCreate', 'ReadWrite', 'None') }
catch { New-Item -ItemType File -Force $again | Out-Null; exit 0 }
try {
    do {
        Remove-Item -Force $again -ErrorAction SilentlyContinue
        $tries = 0
        do { $script:retry = $false; $result = Sync-Once; $tries++ } while ($script:retry -and $tries -lt 3)
    } while (Test-Path $again)
    [IO.File]::WriteAllText("$Repo.log", "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $result`r`n")
} finally { $lock.Dispose() }
