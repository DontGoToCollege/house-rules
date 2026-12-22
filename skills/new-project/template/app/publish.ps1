# Builds AppName as one self-contained x64 exe.
# Usage:  .\publish.ps1         -> AppName.exe, and a copy in Versions\Archive. A running AppName is closed and restarted on it.
#         .\publish.ps1 -Test   -> dist\AppName.exe to try out; nothing archived or replaced
# Refuses a version that's already archived (raise <Version> in the csproj), a compiler warning (the csproj makes it an
# error), and a build that fails its own checks (--selftest) or can't draw its window (--smoke).
param([switch]$Test)

$ErrorActionPreference = "Stop"
$name = "AppName"
$proj = Join-Path $PSScriptRoot "src\$name\$name.csproj"
$out  = Join-Path $PSScriptRoot "dist"
$top  = Join-Path $PSScriptRoot "$name.exe"
$version = ([xml](Get-Content $proj)).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
$archive = Join-Path $PSScriptRoot "Versions\Archive\$name-$version.exe"
if (-not $Test -and (Test-Path $archive)) { throw "Version $version is already archived. Raise <Version> in the csproj, then publish again." }

# The x64 SDK: the dotnet on PATH can be the x86 one, which has no SDK on some PCs.
$dotnet = if (Test-Path "$env:ProgramFiles\dotnet\dotnet.exe") { "$env:ProgramFiles\dotnet\dotnet.exe" } else { "dotnet" }
# Compression makes the download smaller but costs RAM: take it out for an app that stays running (tray, background).
& $dotnet publish $proj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o $out --nologo -v quiet
if ($LASTEXITCODE) { throw "The build failed." }
$exe = Join-Path $out "$name.exe"

foreach ($check in @{ arg = "--selftest"; file = "selftest.txt" }, @{ arg = "--smoke"; file = "smoke.png" }) {
    $file = Join-Path $out $check.file
    Remove-Item $file -ErrorAction SilentlyContinue
    $run = Start-Process $exe -ArgumentList $check.arg, "`"$file`"" -PassThru
    $null = $run.Handle   # without this, ExitCode stays empty
    if (-not $run.WaitForExit(60000)) { $run.Kill(); throw "$($check.arg) didn't finish within a minute; nothing was archived." }
    if ($run.ExitCode -or -not (Test-Path $file)) {
        Get-ChildItem $out -Filter *.txt | Get-Content | Where-Object { $_ -notlike "PASS *" } | Write-Host -ForegroundColor Red
        throw "$($check.arg) failed (exit code $($run.ExitCode)); nothing was archived."
    }
}
if ($Test) { Write-Host "Test build $version passed its checks: $exe" -ForegroundColor Green; return }

# Ask a running copy to close, never kill it: it may hold unsaved work.
$running = @(Get-Process $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $top })
foreach ($p in $running) {
    [void]$p.CloseMainWindow()
    if (-not $p.WaitForExit(15000)) { throw "$name is still open; nothing was archived. Close it, then publish again." }
}
New-Item -ItemType Directory -Force (Split-Path $archive) | Out-Null
Copy-Item $exe $archive
Copy-Item $exe $top
Write-Host ("$name.exe is now $version ({0:N0} MB), copy kept in Versions\Archive" -f ((Get-Item $exe).Length / 1MB)) -ForegroundColor Green
# Started through Windows, so it outlives this script.
if ($running) { [void](Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$top`""; CurrentDirectory = $PSScriptRoot }) }
