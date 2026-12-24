# 자소서랍 개발판 실행기. 창이 열려 있는 동안만 서버를 켜 두고, 켤 때마다 지금 코드로 새로 시작한다.
# 바탕화면 아이콘: wscript.exe hidden.vbs dev\launch.ps1
$root = Split-Path -Parent $PSScriptRoot
$url = 'http://127.0.0.1:4331/'
$title = '자소서랍 개발판'
$script = Join-Path $PSScriptRoot 'server.js'
$dataDir = Join-Path $root 'data-dev'
$logDir = Join-Path $dataDir 'logs'
$pidFile = Join-Path $dataDir 'server.pid'
New-Item -ItemType Directory -Force $logDir | Out-Null

Add-Type -Namespace Jaso -Name DevWindow -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
'@

function Show-Error($message) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($message, $title) | Out-Null
}
function Test-Up {
  try { return (Invoke-RestMethod -TimeoutSec 1 -Uri ($url + 'api/ping')).app -eq 'Jasoseorap' } catch { return $false }
}
function Find-Window {
  $handle = [IntPtr]::Zero
  do { $handle = [Jaso.DevWindow]::FindWindowEx([IntPtr]::Zero, $handle, 'Chrome_WidgetWin_1', $title) }
  while ($handle -ne [IntPtr]::Zero -and -not [Jaso.DevWindow]::IsWindowVisible($handle))
  return $handle
}
function Wait-Window($seconds) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  while (($found = Find-Window) -eq [IntPtr]::Zero -and $timer.Elapsed.TotalSeconds -lt $seconds) { Start-Sleep -Milliseconds 200 }
  return $found
}
function Set-DevIcon($window) {
  if ($window -eq [IntPtr]::Zero) { return }
  # 아이콘을 바꾸지 못해도 개발판은 그대로 열려야 한다.
  try {
    . (Join-Path $root 'window-icon.ps1')
    $command = "`"$env:SystemRoot\System32\wscript.exe`" `"$(Join-Path $root 'hidden.vbs')`" dev\launch.ps1"
    Set-TaskbarIcon $window (Join-Path $PSScriptRoot 'icon.ico') 'Jasoseorap.Dev' $title $command
  } catch { Add-Content -LiteralPath (Join-Path $logDir 'launch.log') -Value "$(Get-Date -Format s) 작업표시줄 아이콘 지정 실패: $($_.Exception.Message)" -Encoding utf8 }
}
function Start-Server {
  $p = Start-Process -FilePath $node -ArgumentList "`"$script`"" -WorkingDirectory $root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'server.log') -RedirectStandardError (Join-Path $logDir 'server.err.log')
  $null = $p.Handle
  Set-Content -LiteralPath $pidFile -Value $p.Id -Encoding ascii
  return $p
}

$node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $node) { Show-Error '개발판을 켜려면 Node.js가 필요합니다.'; exit 1 }

# 이미 열려 있으면 그 창을 앞으로 가져온다. 켜지거나 꺼지는 중이면 끝나기를 기다린다.
$mutex = New-Object Threading.Mutex($false, 'Local\JasoseorapDev')
$mine = $false
while (-not $mine) {
  $window = Find-Window
  if ($window -ne [IntPtr]::Zero) {
    if ([Jaso.DevWindow]::IsIconic($window)) { [void][Jaso.DevWindow]::ShowWindowAsync($window, 9) }
    [void][Jaso.DevWindow]::SetForegroundWindow($window)
    Set-DevIcon $window
    exit 0
  }
  try { $mine = $mutex.WaitOne(300) } catch [Threading.AbandonedMutexException] { $mine = $true }
}

# 지난번 실행기가 갑자기 끝났으면 남은 개발판 서버를 정리한다. 명령줄이 개발판일 때만 끈다.
$old = Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue
if ($old -match '^\d+$') {
  $entry = Get-CimInstance Win32_Process -Filter "ProcessId = $old AND Name = 'node.exe'"
  if ($entry -and $entry.CommandLine.Contains($script)) {
    Stop-Process -Id $old -Force
    Wait-Process -Id $old -Timeout 5 -ErrorAction SilentlyContinue
  }
}

# 새 개발판 창을 열 때 한 번만 확인한다. 원격 확인에 실패해도 현재 코드로 실행한다.
$env:JASOSEORAP_DEV_SYNC = & $node (Join-Path $PSScriptRoot 'sync.js')
$server = Start-Server
try {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  while (-not ($ready = Test-Up) -and -not $server.HasExited -and $timer.Elapsed.TotalSeconds -lt 15) { Start-Sleep -Milliseconds 200 }
  if (-not $ready -or $server.HasExited) {
    $detail = @(Get-Content -LiteralPath (Join-Path $logDir 'server.err.log') -Encoding UTF8 -Tail 5 -ErrorAction SilentlyContinue) -join [Environment]::NewLine
    Show-Error (@('개발판을 켜지 못했습니다.', $detail, '', $logDir) -join [Environment]::NewLine)
    exit 1
  }

  $x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
  $browser = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
    "$x86\Google\Chrome\Application\chrome.exe"
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    "$x86\Microsoft\Edge\Application\msedge.exe"
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
  if (-not $browser) { Show-Error '개발판을 열려면 Chrome이나 Edge가 필요합니다.'; exit 1 }
  Start-Process -FilePath $browser -ArgumentList @("--app=$url", '--window-size=1360,920')

  # 창이 열려 있는 동안 서버가 꺼지면 다시 켠다.
  $window = Wait-Window 30
  Set-DevIcon $window
  while ($window -ne [IntPtr]::Zero) {
    while ([Jaso.DevWindow]::IsWindow($window)) {
      if ($server.HasExited) { $server = Start-Server }
      Start-Sleep -Seconds 1
    }
    $window = Wait-Window 5
    Set-DevIcon $window
  }
  # 마지막 저장과 사용 표시 내려놓기가 끝난 뒤에 끈다. 먼저 끄면 배포본이 "쓰는 중"으로 막힌다.
  try {
    $null = Invoke-RestMethod -Method Post -Uri ($url + 'api/sync/release') -TimeoutSec 5
    $timer.Restart()
    do { Start-Sleep -Milliseconds 500 } while ((Invoke-RestMethod -Uri ($url + 'api/sync') -TimeoutSec 30).held -and $timer.Elapsed.TotalSeconds -lt 60)
  } catch { Add-Content -LiteralPath (Join-Path $logDir 'launch.log') -Value "$(Get-Date -Format s) 사용 표시 확인 실패: $($_.Exception.Message)" -Encoding utf8 }
} finally {
  if (-not $server.HasExited) { Stop-Process -InputObject $server -Force }
  Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex()
}
