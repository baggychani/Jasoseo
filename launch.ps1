# 자소설 실행기 (DailyHindi의 launch.ps1 방식)
# 서버가 떠 있는지 확인 → 없으면 감시자(keep-alive.ps1)를 숨겨서 띄움 → 응답하면 앱 창 열기
# -NewWindow: 설치를 마친 직후. 열려 있던 창은 옛 버전 화면이므로 앞으로 가져오지 않고 새 창을 연다.
param([switch]$NewWindow)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 4321
$url = "http://127.0.0.1:$port/"
$logDir = Join-Path $root 'logs'

function Test-Up {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 -Uri ($url + 'api/ping') -ErrorAction Stop
    $ping = $r.Content | ConvertFrom-Json -ErrorAction Stop
    return $r.StatusCode -eq 200 -and $ping.ok -eq $true -and $ping.app -eq 'Jasoseol'
  } catch { return $false }
}

function Show-LaunchError($message) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($message, '자소설') | Out-Null
}

if (-not (Test-Up)) {
  if (-not (Test-Path -LiteralPath (Join-Path $root 'runtime\node.exe')) -and -not (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue)) {
    Show-LaunchError '자소설을 시작하려면 Node.js가 필요합니다. https://nodejs.org 에서 설치해 주세요.'
    exit 1
  }
  # 감시자를 띄움 (이미 돌고 있으면 스스로 빠짐). 감시자가 서버를 켜고, 꺼지면 다시 켬.
  # hidden.vbs를 거쳐서 창이 전혀 안 뜨게
  Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" `
    -ArgumentList @("`"$(Join-Path $root 'hidden.vbs')`"", 'keep-alive.ps1') -WorkingDirectory $root

  $watch = [Diagnostics.Stopwatch]::StartNew()
  $ready = $false
  do {
    Start-Sleep -Milliseconds 300
    $ready = Test-Up
  } while (-not $ready -and $watch.Elapsed.TotalSeconds -lt 15)

  if (-not $ready) {
    $detail = @(Get-Content -LiteralPath (Join-Path $logDir 'server.err.log') -Encoding UTF8 -Tail 5 -ErrorAction SilentlyContinue) -join [Environment]::NewLine
    if (-not $detail) { $detail = @(Get-Content -LiteralPath (Join-Path $logDir 'server.log') -Encoding UTF8 -Tail 3 -ErrorAction SilentlyContinue) -join [Environment]::NewLine }
    Show-LaunchError (@('서버가 15초 안에 켜지지 않았습니다.', $detail, '', '로그 폴더', $logDir) -join [Environment]::NewLine)
    exit 1
  }
}

# 같은 브라우저 프로세스에 일반 창과 앱 창이 함께 있어 MainWindowHandle만으로는 찾을 수 없다.
function Find-JasoseolWindow($skip = @()) {
  $handle = [IntPtr]::Zero
  while ($true) {
    $handle = [Jaso.AppWindow]::FindWindowEx([IntPtr]::Zero, $handle, 'Chrome_WidgetWin_1', '자소설')
    if ($handle -eq [IntPtr]::Zero) { return $handle }
    if ($handle -in $skip -or -not [Jaso.AppWindow]::IsWindowVisible($handle)) { continue }
    $processId = 0
    [void][Jaso.AppWindow]::GetWindowThreadProcessId($handle, [ref]$processId)
    $owner = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($owner.ProcessName -in 'chrome', 'msedge') { return $handle }
  }
}

function Set-JasoseolIcon($handle) {
  # 아이콘을 바꾸지 못해도 자소설은 그대로 열려야 한다.
  try {
    . (Join-Path $root 'window-icon.ps1')
    $command = "`"$env:SystemRoot\System32\wscript.exe`" `"$(Join-Path $root 'hidden.vbs')`" launch.ps1"
    Set-TaskbarIcon $handle (Join-Path $root 'public\app.ico') 'Jasoseol' '자소설' $command
  } catch {
    Add-Content -LiteralPath (Join-Path $logDir 'server.log') -Value "$(Get-Date -Format s) [launch] 작업표시줄 아이콘 지정 실패: $($_.Exception.Message)" -Encoding utf8 -ErrorAction SilentlyContinue
  }
}

function Open-JasoseolWindow($browser) {
  # 첫 창에 제목이 나타날 때까지 연속 클릭으로 들어온 실행 요청을 하나로 묶는다.
  $created = $false
  $gate = [Threading.Mutex]::new($false, "Local\JasoseolLaunch-$port", [ref]$created)
  try {
    if (-not $created) { return }
    Add-Type -Namespace Jaso -Name AppWindow -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hwnd, out int processId);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
'@
    $old = @()
    $handle = Find-JasoseolWindow
    while ($NewWindow -and $handle -ne [IntPtr]::Zero) { $old += $handle; $handle = Find-JasoseolWindow $old }
    if ($handle -ne [IntPtr]::Zero) {
      if ([Jaso.AppWindow]::IsIconic($handle)) { [void][Jaso.AppWindow]::ShowWindowAsync($handle, 9) } # SW_RESTORE
      [void][Jaso.AppWindow]::SetForegroundWindow($handle)
      Set-JasoseolIcon $handle
      return
    }
    Start-Process -FilePath $browser -ArgumentList @("--app=$url", '--window-size=1360,920')
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
      Start-Sleep -Milliseconds 150
      $handle = Find-JasoseolWindow $old
    } while ($handle -eq [IntPtr]::Zero -and $timer.Elapsed.TotalSeconds -lt 15)
    if ($handle -ne [IntPtr]::Zero) { Set-JasoseolIcon $handle }
  } finally {
    $gate.Dispose()
  }
}

# Chrome 앱 창을 우선하고, 설치되지 않은 PC에서는 기존 실행 방식을 유지한다.
$x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
  "$x86\Google\Chrome\Application\chrome.exe"
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  "$x86\Microsoft\Edge\Application\msedge.exe"
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if ($browser) { Open-JasoseolWindow $browser }
else { Start-Process -FilePath $url }
