# 설치 파일이 파일을 복사하기 직전에 실행한다.
#  1) 실행 중인 자소설을 끈다. 2) 저장소(git)로 쓰던 PC라면 설정과 글을 복사해 이어 쓴다. 원본은 지우지 않는다.
param(
  [Parameter(Mandatory)][string]$App,      # 설치할 폴더
  [Parameter(Mandatory)][string]$Data,     # 글과 설정을 두는 폴더
  [Parameter(Mandatory)][string]$Startup,  # 시작프로그램 폴더
  [Parameter(Mandatory)][string]$Result    # 이어 쓸 설치본 경로 또는 오류 문구를 적는 파일
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($true)
$powershell = Join-Path $PSHOME 'powershell.exe'
$previous = $null

function Test-Install($Root) {
  $Root -and (Test-Path -LiteralPath (Join-Path $Root 'server.js')) -and (Test-Path -LiteralPath (Join-Path $Root 'stop.ps1'))
}
function Stop-Install($Root) {
  $out = & $powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root 'stop.ps1') -ForInstall
  if ($LASTEXITCODE) { throw '실행 중인 자소설을 끄지 못했습니다. 컴퓨터를 다시 시작한 뒤 설치해 주세요.' }
}

try {
  $source = $null
  $shell = New-Object -ComObject WScript.Shell
  foreach ($name in '자소서 작업실 서버.lnk', '자소설 서버.lnk') {
    $link = Join-Path $Startup $name
    if (!(Test-Path -LiteralPath $link)) { continue }
    if ($shell.CreateShortcut($link).Arguments -match '^"(.+)\\hidden\.vbs"') {
      $root = $Matches[1]
      if ($root -ne $App -and (Test-Install $root)) { $source = $root; break }
    }
  }

  if ($source) { $previous = $source; Stop-Install $source }
  if (Test-Install $App) { if (!$previous) { $previous = $App }; Stop-Install $App }
  $busy = Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter 'LocalPort = 4321 AND State = 2'
  if ($busy) { throw '다른 프로그램이 4321 포트를 쓰고 있어 설치할 수 없습니다. 컴퓨터를 다시 시작한 뒤 설치해 주세요.' }

  if ($source) {
    New-Item -ItemType Directory -Force $Data | Out-Null
    # 완전히 복사한 다음 한 번에 이름을 바꾼다. 이미 있던 자료는 옆에 보관한다.
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    foreach ($name in 'data', 'config.json') {
      $from = Join-Path $source $name
      $to = Join-Path $Data $name
      $temp = "$to.importing"
      if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Recurse -Force }
      if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination $temp -Recurse -Force }
    }
    foreach ($name in 'data', 'config.json') {
      $to = Join-Path $Data $name
      if (Test-Path -LiteralPath $to) { Move-Item -LiteralPath $to -Destination "$to.before-$stamp" }
      if (Test-Path -LiteralPath "$to.importing") { Move-Item -LiteralPath "$to.importing" -Destination $to }
    }
  }
  [IO.File]::WriteAllText($Result, [string]$previous, $utf8)
} catch {
  if ($previous) {
    Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" -WorkingDirectory $previous `
      -ArgumentList @("`"$(Join-Path $previous 'hidden.vbs')`"", 'keep-alive.ps1')
  }
  [IO.File]::WriteAllText($Result, $_.Exception.Message, $utf8)
  exit 1
}
