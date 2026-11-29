<#
Syncs Claude Code chats (~\.claude\projects) with the private repo DontGoToCollege/claude-chats, so `claude --resume`
in a project folder lists that project's chats from every computer. house-rules runs it in the background when a chat
starts and after each reply; Get-ClaudeRules.ps1 runs it at sign-in. It never asks anything and does nothing offline.
- Chats are stored by their folder relative to Projects (Perch\, and _root\ for Projects itself), and each computer
  maps them back to its own Projects folder, wherever that is. Chats from folders outside Projects stay on their
  computer, and so does every memory folder (memory is per computer).
- Transcripts only grow, so when both sides have a file the larger one wins. Nothing is ever deleted on either side.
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

    $pulled = 0; $sent = 0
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
