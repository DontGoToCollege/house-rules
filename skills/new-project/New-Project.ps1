<# Starts a project from the template next to this script: files, names filled in, git set up. Nothing goes to GitHub.

    New-Project.ps1 -Name Lantern -Description "Dims the screen at night"           a Windows app (WPF, .NET 10)
    New-Project.ps1 -Name lantern-site -Description "..." -NoApp                    anything else: README, LICENSE, CLAUDE.md, .gitignore
    -Into <folder>   where the project folder goes (default: projectsFolder in ~\.claude\house-rules.json or
                     ~\.claude\claude-rules\settings.json, else ~\Music\Claude\Projects)
LICENSE and README name the GitHub account gh is signed in as. #>
param(
    [Parameter(Mandatory)][string]$Name,
    [Parameter(Mandatory)][string]$Description,
    [switch]$NoApp,
    [string]$Into
)
$ErrorActionPreference = 'Stop'
if (-not $NoApp -and $Name -cnotmatch '^[A-Z][A-Za-z0-9]*$') { throw "An app's name is also its namespace: a capital first, then letters and digits only." }
if ($Name -notmatch '^[A-Za-z0-9][\w .-]*$') { throw "'$Name' doesn't work as a folder and GitHub name." }
if (-not $Into) {
    # The same order as hooks/setup.ts: the first of the two files that can be read, else the default.
    foreach ($f in 'house-rules.json', 'claude-rules\settings.json') {
        try { $settings = [IO.File]::ReadAllText("$env:USERPROFILE\.claude\$f") | ConvertFrom-Json } catch { continue }
        if ($settings) { break }
    }
    $Into = ("$($settings.projectsFolder)".Trim() -replace '^~(?=[\\/]|$)', $env:USERPROFILE -replace '\\', '/' -replace '^/([A-Za-z])/', '$1:/' -replace '(?<!^)/{2,}', '/').TrimEnd('/')
    if ($Into -notmatch '^([A-Za-z]:/|/).' -or $Into -match '/\.\.?(/|$)' -or "$($env:USERPROFILE -replace '\\', '/')/".StartsWith("$Into/", [StringComparison]::OrdinalIgnoreCase)) { $Into = "$env:USERPROFILE\Music\Claude\Projects" }
}
# offline, gh still knows from its own config who is signed in
$owner = & { $ErrorActionPreference = 'Continue'; $n = gh api user --jq .login 2>$null; if ($LASTEXITCODE) { $n = gh config get -h github.com user 2>$null }; $n }
if ($LASTEXITCODE -or -not $owner) { throw "Couldn't read your GitHub account: sign in with 'gh auth login' and run this again." }
$to = Join-Path $Into $Name
if (Test-Path $to) { throw "$to already exists." }

$utf8 = New-Object Text.UTF8Encoding $false
foreach ($part in @('common') + @(if (-not $NoApp) { 'app' })) {
    $from = Join-Path $PSScriptRoot "template\$part"
    foreach ($f in Get-ChildItem $from -Recurse -File) {
        # A leading _ keeps a template file from acting as the real thing in here (.gitignore, CLAUDE.md).
        $path = Join-Path $to ($f.FullName.Substring($from.Length + 1) -replace 'AppName', $Name -replace '^_gitignore$', '.gitignore' -replace '^_', '')
        New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null
        $about = if ($f.Extension -eq '.csproj') { [Security.SecurityElement]::Escape($Description) } else { $Description }
        [IO.File]::WriteAllText($path, [IO.File]::ReadAllText($f.FullName).Replace('AppName', $Name).Replace('AppOwner', $owner).Replace('AppDescription', $about).Replace('AppYear', (Get-Date).Year), $utf8)
    }
}
git -C $to init -q -b main
if ($LASTEXITCODE) { throw 'git init failed' }
"Created $to. Fill in the lines marked FILL-IN (a release is refused while any is left)."
