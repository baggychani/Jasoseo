# 자소서랍 — 이 컴퓨터에 설치 (노트북 등 새 컴퓨터에서 한 번만 실행)
#  1) Node.js 확인
#  2) 로그인 때 서버 자동 시작(시작프로그램) + 바탕화면 바로가기 만들기
#  3) 서버 켜고 앱 창 열기
# 구글 드라이브 연결은 앱 안에서: 왼쪽 아래 '기기 연동' → Google Drive → 연결 → 폴더 데이터 쓰기
# 실행: install.bat 더블클릭

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root
Add-Type -AssemblyName PresentationFramework
function Show-Msg($m) { [System.Windows.MessageBox]::Show($m, '자소서랍 설치') | Out-Null }

# --- Node.js ---
if (-not (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue)) {
  Show-Msg "Node.js가 없습니다.`nhttps://nodejs.org 에서 LTS를 설치한 뒤 install.bat을 다시 실행해 주세요.`n(또는 PowerShell에서: winget install OpenJS.NodeJS.LTS)"
  exit 1
}

# 이 설치본이 실행한 서버만 재시작한다. 다른 앱이 포트를 쓰면 설치를 중단한다.
try {
  & (Join-Path $root 'stop.ps1') -ForInstall
} catch {
  Show-Msg $_.Exception.Message
  exit 1
}

# --- 바로가기 ---
# wscript + hidden.vbs로 띄움: powershell을 바로 부르면 콘솔 창이 보일 수 있음
$ws = "$env:SystemRoot\System32\wscript.exe"
$icon = Join-Path $root 'public\app-3.ico'
$sh = New-Object -ComObject WScript.Shell
function New-Shortcut($path, $script) {
  $l = $sh.CreateShortcut($path)
  $l.TargetPath = $ws
  $l.Arguments = "`"$(Join-Path $root 'hidden.vbs')`" $script"
  $l.WorkingDirectory = $root
  $l.IconLocation = "$icon,0"
  $l.WindowStyle = 7
  $l.Save()
}
$startupDir = [Environment]::GetFolderPath('Startup')
$desktopDir = [Environment]::GetFolderPath('Desktop')
New-Shortcut (Join-Path $startupDir '자소서랍 서버.lnk') 'keep-alive.ps1'
New-Shortcut (Join-Path $desktopDir '자소서랍.lnk') 'launch.ps1'
# 옛 이름의 바로가기를 지워 중복 실행을 막는다.
Remove-Item -ErrorAction SilentlyContinue -LiteralPath (Join-Path $startupDir '자소서 작업실 서버.lnk'),
  (Join-Path $startupDir '자소설 서버.lnk'), (Join-Path $desktopDir '자소설.lnk')

& (Join-Path $root 'launch.ps1')
Show-Msg "설치 완료!`n`n바탕화면의 '자소서랍'로 여세요. 로그인하면 서버가 자동으로 켜집니다.`n`n데스크톱과 같은 자소서를 쓰려면: 앱 왼쪽 아래 '기기 연동' → Google Drive → 연결 → 폴더 데이터 쓰기"
