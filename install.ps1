# 자소서 작업실 — 이 컴퓨터에 설치 (노트북 등 새 컴퓨터에서 한 번만 실행)
#  1) 구글 드라이브의 '자소서데이터' 폴더를 찾아 config.json에 적음
#  2) 로그인 때 서버 자동 시작(시작프로그램) + 바탕화면 바로가기 만들기
#  3) 서버 켜고 앱 창 열기
# 실행: install.bat 더블클릭  (또는 powershell -ExecutionPolicy Bypass -File install.ps1 [-DataDir 경로])
param([string]$DataDir)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
Add-Type -AssemblyName PresentationFramework
function Show-Msg($m) { [System.Windows.MessageBox]::Show($m, '자소서 작업실 설치') | Out-Null }

# --- Node.js ---
if (-not (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue)) {
  Show-Msg "Node.js가 없습니다.`nhttps://nodejs.org 에서 LTS를 설치한 뒤 install.bat을 다시 실행해 주세요.`n(또는 PowerShell에서: winget install OpenJS.NodeJS.LTS)"
  exit 1
}

# --- 데이터 폴더(구글 드라이브) 찾기 ---
if (-not $DataDir) {
  $candidates = foreach ($d in Get-PSDrive -PSProvider FileSystem) {
    foreach ($name in @('내 드라이브', 'My Drive')) {
      $p = Join-Path $d.Root (Join-Path $name '자소서데이터')
      if (Test-Path -LiteralPath $p) { $p }
    }
  }
  $DataDir = @($candidates) | Select-Object -First 1
}
if (-not $DataDir -or -not (Test-Path -LiteralPath $DataDir)) {
  Show-Msg ("구글 드라이브에서 '내 드라이브\자소서데이터' 폴더를 찾지 못했습니다.`n`n" +
    "1) Google Drive for desktop을 설치하고 로그인했는지`n" +
    "2) 데스크톱에서 올린 '자소서데이터' 폴더가 보이는지 확인한 뒤 다시 실행해 주세요.")
  exit 1
}
$DataDir = (Resolve-Path -LiteralPath $DataDir).Path

# config.json (UTF-8, BOM 없이)
$json = @{ dataDir = $DataDir } | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $root 'config.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

# --- 바로가기 ---
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$icon = Join-Path $root 'public\app.ico'
$sh = New-Object -ComObject WScript.Shell
function New-Shortcut($path, $script) {
  $l = $sh.CreateShortcut($path)
  $l.TargetPath = $ps
  $l.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $root $script)`""
  $l.WorkingDirectory = $root
  $l.IconLocation = "$icon,0"
  $l.WindowStyle = 7
  $l.Save()
}
New-Shortcut (Join-Path ([Environment]::GetFolderPath('Startup')) '자소서 작업실 서버.lnk') 'keep-alive.ps1'
New-Shortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) '자소서 작업실.lnk') 'launch.ps1'

# --- 이미 돌고 있는 서버가 있으면 새 설정으로 다시 켜지게 node만 끔(감시자가 2초 뒤 다시 켬) ---
Get-NetTCPConnection -LocalPort 4321 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 1

& (Join-Path $root 'launch.ps1')
Show-Msg "설치 완료!`n`n데이터 폴더: $DataDir`n바탕화면의 '자소서 작업실'로 여세요. 로그인하면 서버가 자동으로 켜집니다."
