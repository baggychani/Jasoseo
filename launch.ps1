# 자소설 실행기 (DailyHindi의 launch.ps1 방식)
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

# Chrome 앱 창을 우선하고, 설치되지 않은 PC에서는 기존 실행 방식을 유지한다.
$x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
  "$x86\Google\Chrome\Application\chrome.exe"
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  "$x86\Microsoft\Edge\Application\msedge.exe"
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if ($browser) { Start-Process -FilePath $browser -ArgumentList @("--app=$url", '--window-size=1360,920') }
else { Start-Process -FilePath $url }
