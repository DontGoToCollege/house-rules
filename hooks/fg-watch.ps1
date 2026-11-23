# house-rules: prints "<pid><tab><exe path>" each time the foreground window changes.
# Started once per session by register.ts; exits with Claude (-Owner) or when its output closes.
param([int]$Owner = 0)
Add-Type -Name W -Namespace HouseRulesFg -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out int pid);
'@
$last = [IntPtr]::Zero
$n = 0
try {
  while ($true) {
    $h = [HouseRulesFg.W]::GetForegroundWindow()
    if ($h -ne [IntPtr]::Zero -and $h -ne $last) {
      $last = $h
      $p = 0
      [void][HouseRulesFg.W]::GetWindowThreadProcessId($h, [ref]$p)
      $exe = try { (Get-Process -Id $p -ErrorAction Stop).Path } catch { '' }
      [Console]::Out.WriteLine("$p`t$exe")
      [Console]::Out.Flush()
    }
    if ($Owner -and (++$n % 50) -eq 0 -and -not (Get-Process -Id $Owner -ErrorAction SilentlyContinue)) { exit }
    Start-Sleep -Milliseconds 100
  }
} catch { exit }
