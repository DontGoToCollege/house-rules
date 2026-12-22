<# How many swarm lanes this PC can take right now without running out of memory or disk, as one line of JSON.

    pc-room.ps1 [-Path <folder>]               lanes, what sets that number, and the readings behind it
    pc-room.ps1 [-Path <folder>] -WaitMinutes 10   waits until there's room for one more build or test (ok: true/false)

Running out of commit memory (RAM + page file) is what makes programs crash; a busy processor only makes them slow.
So memory and disk keep a reserve that lanes never get, and the processor only sets an upper limit.
Lane cost: 8 FileHub builds, then 8 self-tests, took about 1 GB each (2026-12-22); 2.5 leaves room for a test copy of the app too. #>
param([string]$Path = (Get-Location).Path, [double]$WaitMinutes = 0)
$ErrorActionPreference = 'Stop'
$laneCommit = 2.5; $laneRam = 2; $laneDisk = 2; $keepDisk = 10   # GB

function Read-Room {
    $o = Get-CimInstance Win32_OperatingSystem -Property FreeVirtualMemory, TotalVirtualMemorySize, FreePhysicalMemory, TotalVisibleMemorySize
    $commit = $o.FreeVirtualMemory / 1MB; $ram = $o.FreePhysicalMemory / 1MB
    $keepCommit = [math]::Max(6.0, 0.15 * $o.TotalVirtualMemorySize / 1MB)
    $keepRam = [math]::Max(3.0, 0.10 * $o.TotalVisibleMemorySize / 1MB)
    $disk = [IO.DriveInfo]::new([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($Path))).AvailableFreeSpace / 1GB
    $by = [ordered]@{
        'processor'       = [math]::Floor([Environment]::ProcessorCount / 2)
        'memory'          = [math]::Floor(($commit - $keepCommit) / $laneCommit)
        'physical memory' = [math]::Floor(($ram - $keepRam) / $laneRam)
        'disk space'      = [math]::Floor(($disk - $keepDisk) / $laneDisk)
    }
    $least = $by.GetEnumerator() | Sort-Object Value | Select-Object -First 1
    [pscustomobject]@{
        lanes = [int][math]::Max(0.0, $least.Value); limit = $least.Key
        ok = ($commit -ge $keepCommit) -and ($ram -ge $keepRam) -and ($disk -ge $keepDisk / 2)
        threads = [Environment]::ProcessorCount; commitFreeGB = [math]::Round($commit, 1); ramFreeGB = [math]::Round($ram, 1); diskFreeGB = [math]::Round($disk, 1)
    }
}

$until = (Get-Date).AddMinutes($WaitMinutes)
$room = Read-Room
while (-not $room.ok -and (Get-Date) -lt $until) { Start-Sleep 5; $room = Read-Room }
$room | ConvertTo-Json -Compress
