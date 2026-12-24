# 자소서랍 — 서버 감시자
# 서버(node server.js)를 띄우고, 어떤 이유로든 꺼지면 몇 초 뒤 자동으로 다시 켠다.
# 창 없이 백그라운드에서 돈다. 한 번에 하나만 실행됨.
# 끄려면: stop.bat

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root

# 중복 실행 방지
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\JasoseorapKeepAlive', [ref]$created)
if (-not $created) { exit 0 }

# 복사 도중 전원이 꺼진 경우 다음 시작에서 프로그램만 복원한다.
$homeDir = Join-Path (Split-Path -Parent (Split-Path -Parent $root)) 'Jasoseorap'
$backup = Join-Path $homeDir 'rollback'
if ((Test-Path -LiteralPath (Join-Path $root 'installed.json')) -and (Test-Path -LiteralPath "$backup\pending.json")) {
  & "$backup\program\runtime\node.exe" "$backup\recover.js" resume $root $homeDir
  if ($LASTEXITCODE) { exit 1 }
}

$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'server.log'
$errLog = Join-Path $logDir 'server.err.log'
Set-Content -LiteralPath (Join-Path $logDir 'keep-alive.pid') -Value $PID -Encoding ascii

function Write-Log($msg) {
  Add-Content -Path $log -Value ("{0} [keep-alive] {1}" -f (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss.fffzzz'), $msg) -Encoding utf8
}

# 한 번 실행한 서버의 출력(.out/.cur)을 누적 로그로 옮김.
# 서버가 끝난 뒤에, 그리고 시작 전에도 함: stop.bat으로 감시자째 꺼져서 못 옮긴 지난 출력이 새 실행에 덮이지 않게
function Merge-RunLogs {
  foreach ($pair in @(@("$log.out", $log), @("$errLog.cur", $errLog))) {
    if (Test-Path $pair[0]) {
      Get-Content $pair[0] -Encoding utf8 | Add-Content -Path $pair[1] -Encoding utf8
      Remove-Item $pair[0] -Force -ErrorAction SilentlyContinue
    }
  }
}

# exe로 설치했으면 함께 들어 있는 Node.js를 쓴다.
$node = Join-Path $root 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
if (-not $node) { $node = 'C:\Program Files\nodejs\node.exe' }
$serverScript = '"' + (Join-Path $root 'server.js') + '"'

$env:JASOSEORAP_WATCHED = '1'
$fails = 0
while ($true) {
 try {
  # 로그가 너무 커지면 하나 밀어둠
  foreach ($f in @($log, $errLog)) {
    if ((Test-Path $f) -and (Get-Item $f).Length -gt 5MB) { Move-Item $f "$f.old" -Force }
  }

  Merge-RunLogs
  Write-Log "서버 시작"
  $started = Get-Date
  $p = Start-Process -FilePath $node -ArgumentList $serverScript -WorkingDirectory $root `
        -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput "$log.out" -RedirectStandardError "$errLog.cur"
  $null = $p.Handle   # 핸들을 잡아둬야 종료 코드를 읽을 수 있음 (PS 5.1)
  $p.WaitForExit()
  $code = $p.ExitCode

  # 이번 실행의 출력을 누적 로그로 옮김
  Merge-RunLogs
  Write-Log "서버 종료 (코드 $code)"

  if ($code -eq 42) {
    # 업데이트 시도 후 즉시 다시 시작한다. 다음 확인은 한 시간 뒤에 한다.
    $env:JASOSEORAP_UPDATE_DELAY = '1'
    $fails = 0
    continue
  }
  if ($code -eq 3) {
    # 포트를 다른 프로세스가 이미 쓰는 중 → 그게 꺼질 때까지 기다렸다가 다시 시도
    Start-Sleep -Seconds 30
    continue
  }
  # 금방 죽기를 반복하면 간격을 늘림(최대 60초)
  if (((Get-Date) - $started).TotalSeconds -lt 10) { $fails++ } else { $fails = 0 }
  Start-Sleep -Seconds ([Math]::Min(60, 2 * [Math]::Pow(2, [Math]::Min($fails, 5))))
 } catch {
  # 감시자 자체의 오류로 감시가 멈추지 않게 함
  try { Write-Log "감시자 오류: $($_.Exception.Message)" } catch {}
  Start-Sleep -Seconds 5
 }
}
