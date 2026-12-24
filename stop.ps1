# 자소서랍 종료. 포트 및 PID 파일은 후보를 찾는 데만 사용한다.
param([switch]$ForInstall)

$ErrorActionPreference = 'Stop'

function Test-JasoseorabCommand($Entry, $Root, $Watcher) {
  # -Command 안의 문자열이나 다른 설치본의 동명 스크립트는 허용하지 않는다.
  if (!$Entry -or !$Entry.CommandLine -or !$Entry.ExecutablePath) { return $false }
  $exe = [regex]::Escape($Entry.ExecutablePath)
  if (!$Watcher) {
    if ($Entry.Name -ne 'powershell.exe') { return $false }
    $file = [regex]::Escape((Join-Path $Root 'keep-alive.ps1'))
    $pattern = '^(?:"?powershell(?:\.exe)?"?|"?{0}"?)(?:\s+-(?:NoProfile|ExecutionPolicy\s+Bypass|WindowStyle\s+Hidden))*\s+-File\s+"?{1}"?$' -f $exe, $file
  } else {
    if ($Entry.Name -ne 'node.exe' -or $Entry.ParentProcessId -ne $Watcher.ProcessId -or
        !$Entry.CreationDate -or $Entry.CreationDate -lt $Watcher.CreationDate) { return $false }
    # 구버전의 상대 경로는 확인된 같은 설치본의 감시자 자식일 때만 인정한다.
    $file = [regex]::Escape((Join-Path $Root 'server.js'))
    $pattern = '^(?:"?node(?:\.exe)?"?|"?{0}"?)\s+"?(?:{1}|server\.js)"?$' -f $exe, $file
  }
  return $Entry.CommandLine.Trim() -match $pattern
}

function Get-JasoseorabHandle($Entry) {
  if (!$Entry.CreationDate -or $Entry.ProcessId -eq $PID -or
      $Entry.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId) {
    throw '현재 세션의 자소서랍 프로세스인지 확인할 수 없습니다.'
  }
  $owner = Invoke-CimMethod -InputObject $Entry -MethodName GetOwnerSid
  if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
    throw '현재 사용자의 자소서랍 프로세스인지 확인할 수 없습니다.'
  }
  # 조회 중 PID가 재사용됐으면 중단한다. 이후에는 PID 대신 이 핸들로 종료한다.
  $live = Get-Process -Id $Entry.ProcessId
  $null = $live.Handle
  if ($live.HasExited -or $live.Path -ne $Entry.ExecutablePath -or
      [Math]::Abs(($live.StartTime.ToUniversalTime() - $Entry.CreationDate.ToUniversalTime()).TotalMilliseconds) -ge 1) {
    throw '프로세스가 변경됐습니다. 다시 시도해 주세요.'
  }
  return $live
}

function Get-JasoseorabListener {
  Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter 'LocalPort = 4321 AND State = 2' |
    Where-Object { $_.LocalAddress -in '127.0.0.1','0.0.0.0','::' } |
    Select-Object -ExpandProperty OwningProcess -Unique
}

$pidFile = Join-Path $PSScriptRoot 'logs\keep-alive.pid'
$watchId = 0
$watch = $null
$servers = @()
if ((Test-Path -LiteralPath $pidFile) -and
    [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw), [ref]$watchId) -and $watchId -gt 0) {
  $entry = Get-CimInstance Win32_Process -Filter "ProcessId = $watchId AND Name = 'powershell.exe'"
  if (Test-JasoseorabCommand $entry $PSScriptRoot $null) {
    $watch = Get-JasoseorabHandle $entry
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $watchId AND Name = 'node.exe'"
    foreach ($child in $children) {
      if (Test-JasoseorabCommand $child $PSScriptRoot $entry) { $servers += Get-JasoseorabHandle $child }
    }
  }
}

$busy = '4321 포트를 이 설치본의 서버로 확인할 수 없습니다. 해당 프로그램을 직접 종료하거나 다른 설치본이 실행 중인지 확인해 주세요.'
if ($ForInstall) {
  foreach ($listener in Get-JasoseorabListener) {
    if ($listener -notin $servers.Id) { throw $busy }
  }
}
# 감시자를 먼저 끄고 그 자식 서버가 종료됐는지까지 확인한다.
foreach ($target in (@($watch) + $servers)) {
  if (!$target -or $target.HasExited) { continue }
  Stop-Process -InputObject $target -Force
  if (!$target.WaitForExit(5000)) { throw '자소서랍 종료를 확인하지 못했습니다.' }
}
if (Get-JasoseorabListener) { throw $busy }
if ($watch) { Write-Output '자소서랍 서버와 감시자를 종료했습니다.' }
elseif (!$ForInstall) { Write-Output '이 설치본에서 실행 중인 자소서랍 서버가 없습니다.' }
