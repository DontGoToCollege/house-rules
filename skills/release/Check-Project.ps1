<# Checks one project against the rules a script can check. house-rules runs it before every release; run it by hand on an old
   project before working on it again. Reads only, changes nothing.

    Check-Project.ps1 [-Project <folder>]      exit code 0 = fine, 1 = something to fix, 2 = the check itself couldn't run

FIX lines stop a release, NOTE lines don't. A file or CLAUDE.md that was already too big at the last release may stay, but not grow.
A C# class spread over many files, or an area note (docs\notes), that gets too big is only ever a NOTE.
A project's own rules go in its .claude\checks.json (all paths with /, * matches anything):

    { "ignore": ["source/*"],                                    code that isn't ours: not measured
      "noTitle": "tray icon only",                               a Windows app with no window title to carry the version
      "rules": [ { "find": "StatusChanged \\+=",                 regex no line may match
                   "in": ["src/*.cs"], "except": ["*/IndexingStatus.cs"],
                   "why": "Subscribe through IndexingStatus.cs, so every screen shows the same passes." } ] } #>
param([string]$Project = (Get-Location).Path)
$ErrorActionPreference = 'Stop'
$maxLines = 800; $maxNotes = 10KB; $maxClass = 2000; $maxArea = 12KB
$code = '\.(cs|ts|tsx|js|mjs|jsx|ps1|py|cpp|h|ahk)$'
$notOurs = '*node_modules/*', '*vendor/*', '*/detours/*', '*.min.js', '*.d.ts', '*.g.cs', '*.Designer.cs'

function Read-Git { $out = & git -c core.quotePath=false -C $root @args; if ($LASTEXITCODE) { throw "git $args failed" }; $out }
function Test-Like([string]$path, $patterns) { foreach ($p in $patterns) { if ($path -like $p) { return $true } }; $false }
function Get-Bytes([string]$file) { [Text.Encoding]::UTF8.GetByteCount([IO.File]::ReadAllText("$root/$file").Replace("`r", '')) }
function Add-Fix([string]$text) { $script:fixes += "FIX  $text" }

try {
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $root = & git -C $Project rev-parse --show-toplevel
    if ($LASTEXITCODE) { throw "$Project isn't a git repo" }
    $fixes = @(); $notes = @()
    $files = @(Read-Git ls-files -co --exclude-standard | Where-Object { Test-Path -LiteralPath "$root/$_" -PathType Leaf })
    $null = & git -C $root rev-parse -q --verify HEAD; $history = $LASTEXITCODE -eq 0   # a new project has no commit yet
    $tag = if ($history) { Read-Git tag --merged HEAD --sort=-creatordate | Select-Object -First 1 }
    $atTag = @(if ($tag) { Read-Git ls-tree -r --name-only $tag })
    $own = if (Test-Path "$root/.claude/checks.json") { [IO.File]::ReadAllText("$root/.claude/checks.json") | ConvertFrom-Json }

    # Too big, and bigger than at the last release. Without a release yet there is nothing to compare with: a note.
    function Test-Size([string]$file, $now, $max, [scriptblock]$before, [string]$unit, [string]$how) {
        if ($now -le $max) { return }
        if (-not $tag) { $script:notes += "NOTE $file is $now $unit (the limit is $max)."; return }
        $was = if ($atTag -ccontains $file) { & $before } else { 0 }
        if ($now -gt $was) { Add-Fix "$file is $now $unit, over the $max limit and up from $was at $tag. $how" }
        else { $script:notes += "NOTE $file is $now $unit (over $max, but not growing)." }
    }
    $classes = @{}
    foreach ($f in $files) {
        if ($f -notmatch $code -or (Test-Like $f ($notOurs + @($own.ignore)))) { continue }
        $lines = [IO.File]::ReadAllLines("$root/$f")
        # shortcut: a file counts whole, for the first partial class in it; count per class if files start to hold several big ones
        $class = if ($f -like '*.cs') { $lines -match '^\s*([a-z]+\s+)*partial\s+class\s+\w' | Select-Object -First 1 }
        if ($class) {
            $space = $lines -match '^\s*namespace\s' | Select-Object -First 1
            $key = "$($space -replace '^\s*namespace\s+|[\s;{].*$').$($class -replace '^.*?\bclass\s+(\w+).*$', '$1')"
            if (-not $classes[$key]) { $classes[$key] = @{ lines = 0; files = 0 } }
            $classes[$key].lines += $lines.Count; $classes[$key].files++
        }
        Test-Size $f $lines.Count $maxLines { @(Read-Git show "${tag}:$f").Count } 'lines' 'Move something out into its own file (C#: a partial class file), with no behaviour change.'
    }
    # A self-test is a list of separate checks, so its size says nothing.
    foreach ($c in $classes.GetEnumerator() | Where-Object { $_.Value.lines -gt $maxClass -and $_.Key -notlike '*SelfTest' } | Sort-Object { -$_.Value.lines }) {
        $notes += "NOTE class $(($c.Key -split '\.')[-1]) is $($c.Value.lines) lines over $($c.Value.files) files (the limit is $maxClass). Before adding to it, move one of its jobs into a class of its own."
    }
    foreach ($f in $files | Where-Object { $_ -in 'CLAUDE.md', '.claude/CLAUDE.md' }) {
        Test-Size $f (Get-Bytes $f) $maxNotes { [int]@(Read-Git cat-file -s "${tag}:$f")[0] } 'bytes' 'Every chat loads it: move what only some work needs into docs\notes\<area>.md.'
    }
    foreach ($f in $files -like 'docs/notes/*.md') {
        $size = Get-Bytes $f
        if ($size -gt $maxArea) { $notes += "NOTE $f is $size bytes (the limit is $maxArea). It's read whole before work on that area: shorten it, or split it by topic." }
    }

    # Notes naming a file this project once had and no longer does. (A name it never had is another project's, or a placeholder.)
    $names = @{}; foreach ($f in $files) { $names[($f -split '/')[-1]] = 1 }
    $gone = @{}; foreach ($f in @(if ($history) { Read-Git log --no-renames --diff-filter=D --format= --name-only })) { if ($f) { $n = ($f -split '/')[-1]; if (-not $names[$n]) { $gone[$n] = 1 } } }
    foreach ($f in $files | Where-Object { $_ -like '*.md' -and $_ -notlike '*CHANGELOG.md' -and -not (Test-Like $_ ($notOurs + @($own.ignore))) }) {
        $n = 0
        foreach ($line in [IO.File]::ReadAllLines("$root/$f")) {
            $n++
            foreach ($m in [regex]::Matches($line, '`([^`\s*<>]+\.\w+)`')) {
                $name = ($m.Groups[1].Value -split '[\\/]')[-1]
                if ($gone[$name]) { Add-Fix "${f}:$n names $name, which is gone from this project. Correct the sentence or delete it." }
            }
        }
    }

    # The basics
    if ($files -notcontains 'README.md') { Add-Fix 'There is no README.md (the new-project skill has its layout).' }
    if (-not ($files -match '^LICENSE(\.\w+)?$')) { Add-Fix 'There is no LICENSE (the new-project skill has its text).' }

    foreach ($f in $files -match '^(README|CLAUDE)\.md$') { if ([IO.File]::ReadAllText("$root/$f").Contains('FILL-IN:')) { Add-Fix "$f still has template text to replace (FILL-IN)." } }

    # C#: a warning stops the build, in the project file or in publish.ps1
    $props = @($files -match '(^|/)Directory\.Build\.props$' | ForEach-Object { [IO.File]::ReadAllText("$root/$_") }) -join "`n"
    $publish = [string]$(if (Test-Path "$root/publish.ps1") { [IO.File]::ReadAllText("$root/publish.ps1") })   # [string]: "nothing" -notmatch is neither true nor false
    foreach ($f in $files -match '\.csproj$' | Where-Object { -not (Test-Like $_ @($own.ignore)) }) {
        $text = [IO.File]::ReadAllText("$root/$f") + $props
        if ($text -notmatch '<TreatWarningsAsErrors>\s*true' -and $publish -notmatch 'warnaserror|: warning ') { Add-Fix "$f lets compiler warnings through. Add <TreatWarningsAsErrors>true</TreatWarningsAsErrors> and fix what it finds." }
        if ($text -notmatch '<Nullable>\s*enable') { Add-Fix "$f has null checks off. Add <Nullable>enable</Nullable> and fix what it finds." }
    }

    # Owner's rule (2026-12-26): an app shows its version by its name, top left. The window title is what a script can see.
    $apps = @($files -match '\.csproj$' | Where-Object { -not (Test-Like $_ @($own.ignore)) -and [IO.File]::ReadAllText("$root/$_") -match '<Use(WPF|WindowsForms)>\s*true' })
    $title = '\bTitle\s*=[^;\r\n]*(Version|\bver\.)'
    # a WinForms window sets its own Text; a label's (label.Text = ..., or one in an initializer, ending in a comma) isn't a title
    if ($apps | Where-Object { [IO.File]::ReadAllText("$root/$_") -match '<UseWindowsForms>\s*true' }) { $title += '|(?m)^\s*(this\.)?Text\s*=[^;\r\n]*(Version|\bver\.)[^;\r\n]*;' }
    if ($apps -and -not $own.noTitle -and -not ($files -match '\.(cs|xaml)$' | Where-Object { -not (Test-Like $_ @($own.ignore)) -and [IO.File]::ReadAllText("$root/$_") -match $title })) {
        Add-Fix "$($apps[0]): no window title has the version. Make it `"Name 1.2.3`", top left (an app with no window of its own says why: `"noTitle`" in .claude\checks.json)."
    }

    # An app that changes the owner's Windows needs a test mode, or a test copy does it for real (FileHub, 2026-12-22)
    $source = @($files -match '\.(cs|js|ts|rs|py)$' | Where-Object { -not (Test-Like $_ ($notOurs + @($own.ignore))) })
    $changes = @($source | Where-Object { [IO.File]::ReadAllText("$root/$_") -match 'CurrentVersion\\+Run\b|Schedule\.Service|schtasks|setLoginItemSettings|SetWindowsHookEx|RegisterHotKey' })
    if ($changes -and -not ($source | Where-Object { [IO.File]::ReadAllText("$root/$_") -match '["'']--test["'']' })) {
        $notes += "NOTE $($changes[0]) changes sign-in, hotkeys or hooks, but the app has no --test mode. Give it one that leaves those alone (pc-testing skill), also when it runs from a build folder."
    }

    # The project's own rules
    foreach ($rule in $own.rules) {
        if (-not $rule.find -or -not $rule.in -or -not $rule.why) { throw 'a rule in .claude\checks.json needs "find", "in" and "why"' }
        $where = @($files | Where-Object { (Test-Like $_ $rule.in) -and -not (Test-Like $_ $rule.except) })
        if (-not $where) { Add-Fix ".claude/checks.json: no file matches $($rule.in -join ', ') any more, so this rule checks nothing: $($rule.why)"; continue }
        foreach ($f in $where) {
            $n = 0
            foreach ($line in [IO.File]::ReadAllLines("$root/$f")) { $n++; if ($line -cmatch $rule.find) { Add-Fix "${f}:$n breaks a rule of this project: $($rule.why)" } }
        }
    }

    $fixes; $notes
    if ($fixes) { exit 1 }
    "OK   $(Split-Path $root -Leaf): nothing to fix."
    exit 0
} catch { "The check couldn't run: $($_.Exception.Message) (line $($_.InvocationInfo.ScriptLineNumber))"; exit 2 }
