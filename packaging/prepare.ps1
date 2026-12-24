# 설치 파일이 파일을 복사하기 직전에 실행한다.
#  1) 실행 중인 자소서랍을 끈다. stop.ps1이 없던 옛 버전이나 폴더에서 직접 켠 서버도 자소서랍인지 확인한 뒤 끈다.
#  2) 옛 설치본이 있으면 설정과 글을 복사해 이어 쓴다. 옛 폴더와 원본은 지우지 않는다.
param(
  [Parameter(Mandatory)][string]$App,      # 설치할 폴더
  [Parameter(Mandatory)][string]$Data,     # 글과 설정을 두는 폴더
  [Parameter(Mandatory)][string]$OldApp,   # 이름을 바꾸기 전(1.4.0까지)의 설치 폴더
  [Parameter(Mandatory)][string]$OldData,  # 이름을 바꾸기 전의 글과 설정. 복사는 update-recovery.js가 한다.
  [Parameter(Mandatory)][string]$Startup,  # 시작프로그램 폴더
  [Parameter(Mandatory)][string]$Desktop,  # 바탕 화면 폴더
  [Parameter(Mandatory)][string]$Result    # 첫 줄: 실패하면 다시 켤 설치본 또는 오류 문구, 다음 줄부터: 지울 옛 바로가기
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($true)
$url = 'http://127.0.0.1:4321'
[Net.WebRequest]::DefaultWebProxy = $null
$previous = $null
$stopped = $false

# 같은 방식의 다른 앱(keep-alive.ps1, server.js)을 건드리지 않게 내용으로 확인한다.
function Test-Jasoseorap($Root) {
  if (!$Root -or !(Test-Path -LiteralPath (Join-Path $Root 'server.js') -PathType Leaf)) { return $false }
  if ([IO.File]::ReadAllText((Join-Path $Root 'server.js')) -match "app: 'Jaso(seorap|seol)'") { return $true }
  $page = Join-Path $Root 'public\index.html'
  return (Test-Path -LiteralPath $page) -and [IO.File]::ReadAllText($page) -match '<title>[^<]*(자소서랍|자소설|자소서 작업실)'
}
function Get-Listener {
  Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter 'LocalPort = 4321 AND State = 2' |
    Select-Object -ExpandProperty OwningProcess -Unique
}
function Get-Entry($Id) { Get-CimInstance Win32_Process -Filter "ProcessId = $Id" }
function Get-WatcherRoot($Entry) {
  if ($Entry.Name -eq 'powershell.exe' -and $Entry.CommandLine -match '-File\s+"?([^"]+)\\keep-alive\.ps1') { return $Matches[1] }
}
function Get-Api($Path) {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri ($url + $Path)).Content | ConvertFrom-Json } catch { return $null }
}
function Start-Install($Root) {
  $vbs = Join-Path $Root 'hidden.vbs'
  $watch = Join-Path $Root 'keep-alive.ps1'
  if (Test-Path -LiteralPath $vbs) {
    Start-Process "$env:SystemRoot\System32\wscript.exe" -WorkingDirectory $Root -ArgumentList "`"$vbs`" keep-alive.ps1"
  } elseif (Test-Path -LiteralPath $watch) {
    Start-Process (Join-Path $PSHOME 'powershell.exe') -WorkingDirectory $Root -WindowStyle Hidden `
      -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$watch`""
  }
}

try {
  # --- 옛 바로가기 ---
  $shell = New-Object -ComObject WScript.Shell
  $links = @()
  foreach ($folder in $Startup, $Desktop) {
    foreach ($file in Get-ChildItem -LiteralPath $folder -Filter *.lnk -File -ErrorAction SilentlyContinue) {
      try { $arguments = $shell.CreateShortcut($file.FullName).Arguments } catch { continue }
      if ($arguments -match 'dev[\\/]launch\.ps1') { continue }
      if ($arguments -notmatch '"([^"]+)\\(?:hidden\.vbs|keep-alive\.ps1|launch\.ps1)"') { continue }
      $root = $Matches[1]
      if ($root -ne $App -and (Test-Jasoseorap $root)) { $links += [pscustomobject]@{ Path = $file.FullName; Root = $root } }
    }
  }

  # --- 실행 중인 자소서랍 찾기 ---
  $watchers = @()   # 먼저 끈다. 남아 있으면 서버를 다시 켠다.
  $servers = @()
  $running = $null  # 지금 켜져 있는 옛 설치본
  $liveData = $null
  foreach ($entry in Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'") {
    $root = Get-WatcherRoot $entry
    if (!$root -or !(Test-Jasoseorap $root)) { continue }
    $watchers += $entry
    $servers += @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($entry.ProcessId) AND Name = 'node.exe'" |
      Where-Object { $_.CommandLine -match 'server\.js' })
    if ($root -notin $App, $OldApp) { $running = $root }
  }
  foreach ($id in Get-Listener) {
    $entry = Get-Entry $id
    if (!$entry -or $entry.Name -ne 'node.exe') { continue }
    $known = $servers.ProcessId -contains $id
    if (!$known -and (Get-Api '/api/ping').app -notin 'Jasoseorap', 'Jasoseol') { continue }
    if (!$known) { $servers += $entry }
    if ($entry.CommandLine -match '"([^"]+)\\server\.js"' -and $Matches[1] -notin $App, $OldApp) { $running = $Matches[1] }
    $liveData = (Get-Api '/api/info').dataDir
    # 폴더에서 직접 켜면 경로를 알 수 없으므로 데이터 폴더의 위치로 찾는다.
    if (!$running -and $liveData) {
      $root = Split-Path -Parent $liveData
      if ($root -and $root -ne $App -and (Test-Jasoseorap $root)) { $running = $root }
    }
  }
  $source = $running
  if (!$source) { $source = $links.Root | Where-Object { $_ -and $_ -ne $OldApp } | Select-Object -First 1 }
  $current = if (Test-Jasoseorap $App) { $App } elseif (Test-Jasoseorap $OldApp) { $OldApp }
  if ($watchers -or $servers) {
    $previous = if ($running) { $running } else { $current }
  }

  # --- 끄기 ---
  $targets = foreach ($entry in $watchers + $servers) {
    $live = Get-Process -Id $entry.ProcessId -ErrorAction SilentlyContinue
    # 조회하는 사이 다른 프로그램이 같은 번호를 받았으면 건드리지 않는다.
    if ($live -and [Math]::Abs(($live.StartTime - $entry.CreationDate).TotalSeconds) -lt 1) { $live }
  }
  foreach ($live in $targets) {
    if ($live.HasExited) { continue }
    $stopped = $true
    try { Stop-Process -InputObject $live -Force } catch { if (!$live.HasExited) { throw '실행 중인 자소서랍을 끄지 못했습니다. 컴퓨터를 다시 시작한 뒤 설치해 주세요.' } }
    if (!$live.WaitForExit(5000)) { throw '실행 중인 자소서랍을 끄지 못했습니다. 컴퓨터를 다시 시작한 뒤 설치해 주세요.' }
  }
  foreach ($id in Get-Listener) {
    $entry = Get-Entry $id
    $name = if ($entry.ExecutablePath) { $entry.ExecutablePath } elseif ($entry.Name) { $entry.Name } else { "프로세스 $id" }
    throw "다른 프로그램이 자소서랍에 필요한 4321 포트를 쓰고 있습니다. 이 프로그램을 끈 뒤 다시 설치해 주세요: $name (번호 $id)"
  }

  # --- 이어 쓰기 ---
  $dataNow = if ($current -eq $OldApp) { $OldData } else { $Data }
  $written = @(Get-ChildItem -LiteralPath (Join-Path $dataNow 'data\projects') -Filter *.json -File -ErrorAction SilentlyContinue).Count
  $config = $null
  if (!$source -and $liveData -and !$current) { $config = @{ dataDir = $liveData } | ConvertTo-Json }
  if (($source -or $config) -and (!$current -or !$written)) {
    New-Item -ItemType Directory -Force $Data | Out-Null
    # 완전히 복사한 다음 한 번에 이름을 바꾼다. 이미 있던 자료는 옆에 보관한다.
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $names = 'data', 'config.json'
    foreach ($name in $names) {
      $temp = Join-Path $Data "$name.importing"
      if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Recurse -Force }
      if (!$source) { continue }
      $from = Join-Path $source $name
      if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination $temp -Recurse -Force }
    }
    if ($config) { [IO.File]::WriteAllText((Join-Path $Data 'config.json.importing'), $config, (New-Object Text.UTF8Encoding($false))) }
    foreach ($name in $names) {
      $to = Join-Path $Data $name
      if (Test-Path -LiteralPath $to) { Move-Item -LiteralPath $to -Destination "$to.before-$stamp" }
      if (Test-Path -LiteralPath "$to.importing") { Move-Item -LiteralPath "$to.importing" -Destination $to }
    }
  }
  [IO.File]::WriteAllLines($Result, [string[]](@([string]$previous) + @($links.Path | Where-Object { $_ })), $utf8)
} catch {
  if ($stopped -and $previous) { Start-Install $previous }
  [IO.File]::WriteAllText($Result, $_.Exception.Message, $utf8)
  exit 1
}
