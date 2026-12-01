# 자소서 작업실 실행기 (DailyHindi의 launch.ps1 방식)
# 서버가 떠 있는지 확인 → 없으면 감시자(keep-alive.ps1)를 숨겨서 띄움 → 응답하면 앱 창 열기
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
  [System.Windows.MessageBox]::Show($message, '자소서 작업실') | Out-Null
}

if (-not (Test-Up)) {
  if (-not (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue)) {
    Show-LaunchError '자소서 작업실을 시작하려면 Node.js가 필요합니다. https://nodejs.org 에서 설치해 주세요.'
    exit 1
  }
  # 감시자를 띄움 (이미 돌고 있으면 스스로 빠짐). 감시자가 서버를 켜고, 꺼지면 다시 켬.
  $ka = Join-Path $root 'keep-alive.ps1'
  Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', "`"$ka`"") `
    -WorkingDirectory $root -WindowStyle Hidden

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

# Edge 앱 창으로 열기 (없으면 기본 브라우저)
$x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$edge = @("$x86\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) { Start-Process -FilePath $edge -ArgumentList @("--app=$url", '--window-size=1360,920') }
else { Start-Process $url }
