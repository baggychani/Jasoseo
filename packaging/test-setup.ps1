# 배포 자동화가 쓰는 시험: 이전 버전을 설치해 글을 쓴 다음, 자동 업데이트와 같은 방법으로 새 설치 파일을 실행한다.
# 실제 설치 위치와 4321 포트를 쓰므로 GitHub Actions 밖에서는 실행하지 않는다.
param([Parameter(Mandatory)][string]$Previous, [Parameter(Mandatory)][string]$Setup, [string]$Oldest)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'GitHub Actions에서만 실행합니다. 이 PC의 자소서랍을 덮어쓰지 않도록 멈췄습니다.' }
$url = 'http://127.0.0.1:4321'
$text = [IO.File]::ReadAllText("$PSScriptRoot\..\public\app.js")
$version = [regex]::Match($text, "APP_VERSION = '(\d+\.\d+\.\d+)'").Groups[1].Value

function Get-Json($Path) {
  # PowerShell 5.1이 한글을 깨뜨리지 않게 바이트로 받아 푼다.
  $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri ($url + $Path)
  $value = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
  $value # 5.1은 배열을 한 덩어리로 내보내므로 변수에 담아 푼다.
}
# 1.4.0까지는 폴더 이름이 Jasoseol이었다.
$app = "$env:LOCALAPPDATA\Programs\Jasoseorab"
$data = "$env:LOCALAPPDATA\Jasoseorab"
$oldApp = "$env:LOCALAPPDATA\Programs\Jasoseol"
$oldData = "$env:LOCALAPPDATA\Jasoseol"
$setupLog = Join-Path $env:RUNNER_TEMP 'setup.log'
trap { Get-Content -LiteralPath $setupLog -Tail 25 -ErrorAction SilentlyContinue | Out-Host; break }
function Invoke-Setup($File, $Mode) {
  # -Wait는 설치 뒤 계속 켜져 있는 서버까지 기다리므로 쓰지 않는다.
  $process = Start-Process (Resolve-Path $File).Path -WindowStyle Hidden -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', $Mode, "/LOG=`"$setupLog`"" -PassThru
  $null = $process.Handle
  if (!$process.WaitForExit(180000)) { throw "설치가 3분 안에 끝나지 않았습니다: $File" }
  $process.ExitCode
}
function Install-Setup($File, $Mode = '/UPDATE=1') {
  $code = Invoke-Setup $File $Mode
  if ($code) { throw "설치 실패(코드 $code): $File" }
  Wait-Server
}
function Add-Project($Name) {
  $body = [Text.Encoding]::UTF8.GetBytes((@{ name = $Name } | ConvertTo-Json))
  $null = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url/api/projects" -ContentType 'application/json' -Body $body
  if (@(Get-Json '/api/projects').name -notcontains $Name) { throw '이전 버전에 지원서를 만들지 못했습니다.' }
}
# 옛 이름의 폴더는 새 서버가 켜진 뒤 정리한다. 자료는 지우지 않고 백업 폴더에 남긴다.
function Assert-Moved {
  Get-Content "$app\logs\server*.log*" -Encoding utf8 -ErrorAction SilentlyContinue | Select-String '옮기지 못|미룹니다' | Out-Host
  foreach ($i in 1..90) {
    if (!(Test-Path -LiteralPath $oldApp) -and !(Test-Path -LiteralPath $oldData)) { break }
    Start-Sleep -Seconds 1
  }
  if ((Test-Path -LiteralPath $oldApp) -or (Test-Path -LiteralPath $oldData)) {
    Get-Content "$app\logs\*" -Encoding utf8 -ErrorAction SilentlyContinue | Out-Host
    throw '옛 이름의 폴더가 남았습니다.'
  }
  if (!(Get-ChildItem "$data\data-backups\before-rename-*\data\projects\*.json")) { throw '옛 자료의 보관본이 없습니다.' }
  if (Test-Path -LiteralPath "$data\moving-from-old-name") { throw '옮기는 중이라는 표시가 남았습니다.' }
}
function Wait-Server {
  foreach ($i in 1..60) {
    try { return Get-Json '/api/ping' } catch { Start-Sleep -Seconds 1 }
  }
  Get-Content "$env:LOCALAPPDATA\Programs\Jaso*\logs\*" -ErrorAction SilentlyContinue | Out-Host
  throw "설치했지만 자소서랍이 켜지지 않습니다: $File"
}

Add-Type -Namespace Jaso -Name Window -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
'@
function Get-Title { [regex]::Match([IO.File]::ReadAllText("$app\public\index.html"), '<title>(.*?)</title>').Groups[1].Value }
function Wait-Window($Count, $Title = (Get-Title)) {
  foreach ($i in 1..60) {
    $found = 0
    $handle = [IntPtr]::Zero
    while (($handle = [Jaso.Window]::FindWindowEx([IntPtr]::Zero, $handle, 'Chrome_WidgetWin_1', $Title)) -ne [IntPtr]::Zero) { $found++ }
    if ($found -ge $Count) { break }
    Start-Sleep -Milliseconds 500
  }
  if ($found -ne $Count) { throw "$Title 창이 $($found)개입니다 (기대: $($Count)개)" }
}
function Open-App { Start-Process "$env:SystemRoot\System32\wscript.exe" -ArgumentList "`"$app\hidden.vbs`" launch.ps1" }

$old = Install-Setup $Previous
$renaming = Test-Path -LiteralPath $oldApp
$newApp, $newData = $app, $data
if ($renaming) { $app, $data = $oldApp, $oldData }
"이전 버전 $($old.version) 실행 확인"
$name = '업데이트 시험 지원서'
Add-Project $name
$attachment = 'data\files\시험\증빙 서류 (한글).txt'
$null = New-Item -ItemType Directory -Force (Split-Path -Parent "$data\$attachment")
[IO.File]::WriteAllText("$data\$attachment", '첨부 내용')
$machine = ([IO.File]::ReadAllText("$data\config.json") | ConvertFrom-Json).machineId

# 읽을 수 없는 지원서가 있으면 설치를 멈추고 쓰던 버전과 자료를 그대로 다시 켜야 한다.
[IO.File]::WriteAllText("$data\data\projects\broken.json", '{')
if (!(Invoke-Setup $Setup '/UPDATE=1')) { throw '확인에 실패한 설치가 끝까지 진행됐습니다.' }
$kept = Wait-Server
if ($kept.version -ne $old.version -or @(Get-Json '/api/projects').name -notcontains $name) { throw '설치에 실패한 뒤 쓰던 버전으로 돌아가지 못했습니다.' }
if ($renaming -and ((Test-Path "$newData\data") -or (Test-Path "$newApp\installed.json"))) { throw '실패한 설치가 새 폴더에 남았습니다.' }
Remove-Item -LiteralPath "$data\data\projects\broken.json"
$old = $kept
'설치 실패 시 쓰던 버전 유지 확인'

# 작업표시줄에 고정한 아이콘. 실제 고정은 자동화할 수 없어 같은 위치에 바로가기를 둔다.
$pins = "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
$null = New-Item -ItemType Directory -Force $pins
$pin = (New-Object -ComObject WScript.Shell).CreateShortcut("$pins\pin.lnk")
$pin.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$pin.Arguments = "`"$app\hidden.vbs`" launch.ps1"
$pin.WorkingDirectory = $app
$pin.Save()
Move-Item -LiteralPath "$pins\pin.lnk" -Destination "$pins\자소서랍.lnk"

# 옛 버전의 창을 열어 둔 채 업데이트한다. 옛 창의 제목은 새로고침할 때까지 그대로다.
$oldTitle = Get-Title
Open-App
Wait-Window 1 $oldTitle
Start-Sleep -Seconds 4
if ($old.version -ne $env:LATEST.TrimStart('v')) { throw '직전 정식 버전과 설치본이 다릅니다.' }
$expected = (Get-FileHash $Setup).Hash.ToLowerInvariant()
# 앱에서 업데이트할 때처럼 자료 폴더 안에 받아 둔 설치 파일을 실행한다. 실행 중에는 그 폴더를 옮길 수 없다.
$null = New-Item -ItemType Directory -Force "$data\updates"
$candidate = Join-Path "$data\updates" (Split-Path -Leaf $Setup)
Copy-Item -LiteralPath $Setup -Destination $candidate
& node "$PSScriptRoot\apply-candidate.js" $candidate $expected $app
if ($LASTEXITCODE) { throw '이전 버전에서 업데이트를 실행하지 못했습니다.' }
$app, $data = $newApp, $newData
$new = Wait-Server
if ($new.version -ne $version) { throw "새 버전이 아닙니다: $($new.version) (기대: $version)" }
if ($new.boot -eq $old.boot) { throw '서버가 다시 켜지지 않았습니다.' }
if (!$new.autoUpdate) { throw '새 버전에서 자동 업데이트가 꺼져 있습니다.' }
if (@(Get-Json '/api/projects').name -notcontains $name) { throw '업데이트한 뒤 지원서가 보이지 않습니다.' }
if (@(Get-Json '/changes.json')[0].version -ne $version) { throw '새로워진 점이 설치 파일에 없습니다.' }
"새 버전 $($new.version) 실행과 글 보존 확인"

if ([IO.File]::ReadAllText("$data\$attachment") -ne '첨부 내용') { throw '첨부 파일이 옮겨지지 않았습니다.' }
if (([IO.File]::ReadAllText("$data\config.json") | ConvertFrom-Json).machineId -ne $machine) { throw '이 컴퓨터의 설정이 이어지지 않았습니다.' }
if ($renaming) {
  Assert-Moved
  $item = (New-Object -ComObject Shell.Application).Namespace($pins).ParseName('자소서랍.lnk')
  $pin = $item.GetLink
  if ($pin.Arguments -ne "`"$app\hidden.vbs`" launch.ps1" -or $pin.WorkingDirectory -ne $app) { throw "고정한 아이콘이 옛 폴더를 가리킵니다: $($pin.Arguments)" }
  if ($item.ExtendedProperty('System.AppUserModel.ID') -ne 'Jasoseorab') { throw '고정한 아이콘의 이름표가 창과 다릅니다.' }
  '옛 이름의 폴더와 고정한 아이콘 옮기기 확인'
}

# 업데이트 전부터 열려 있던 창을 새 버전도 알아보고 앞으로 가져와야 한다.
Open-App
Start-Sleep -Seconds 6
Wait-Window 1 $oldTitle
if ($oldTitle -ne (Get-Title)) { Wait-Window 0 }
Get-Process chrome, msedge -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
'업데이트 전에 열어 둔 창 알아보기 확인'

# 옛 이름의 바로가기가 남으면 바탕화면에 두 개가 보이고 로그인할 때 감시자가 두 번 켜진다.
foreach ($folder in @{ Desktop = ''; Programs = ''; Startup = ' 서버' }.GetEnumerator()) {
  $dir = [Environment]::GetFolderPath($folder.Key)
  if (!(Test-Path -LiteralPath "$dir\자소서랍$($folder.Value).lnk")) { throw "새 이름의 바로가기가 없습니다: $dir" }
  if (Test-Path -LiteralPath "$dir\자소설$($folder.Value).lnk") { throw "옛 이름의 바로가기가 남았습니다: $dir" }
}
'새 이름의 바로가기 확인'

# 창: 바로가기를 두 번 눌러도 하나만 열리고, 직접 설치한 직후에는 옛 화면 대신 새 창이 열려야 한다.
Open-App
Wait-Window 1
Start-Sleep -Seconds 4 # 첫 실행이 아이콘을 지정하고 끝날 때까지
Open-App
Start-Sleep -Seconds 6
Wait-Window 1
$null = Install-Setup $Setup '/UPDATE=0'
Wait-Window 2
Start-Sleep -Seconds 4
$iconError = Select-String -Path "$app\logs\server.log" -Pattern '아이콘 지정 실패' -Encoding utf8
if ($iconError) { throw $iconError.Line }
'창 하나로 열기, 설치 직후 새 창, 작업표시줄 아이콘 지정 확인'

# 시험 PC에서만 제거하고 같은 설치 파일로 다시 설치한다.
function Uninstall-App {
  $uninstaller = Get-ChildItem -LiteralPath $app -Filter 'unins*.exe' | Select-Object -First 1
  if (!$uninstaller) { throw '제거 프로그램이 없습니다.' }
  $uninstall = Start-Process -FilePath $uninstaller.FullName -WindowStyle Hidden -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -PassThru
  $null = $uninstall.Handle
  if (!$uninstall.WaitForExit(120000) -or $uninstall.ExitCode) { throw '제거 실패' }
}
Uninstall-App
if (!(Test-Path -LiteralPath "$data\config.json")) { throw '설정이 삭제됐습니다.' }
$again = Install-Setup $Setup
if ($again.version -ne $version -or @(Get-Json '/api/projects').name -notcontains $name) { throw '재설치 뒤 지원서 보존 실패' }
'제거·재설치와 설정 및 지원서 보존 확인'

# 새 버전에 문제가 있으면 직전 설치 파일로 되돌릴 수 있어야 한다. 되돌린 뒤 다시 올라와도 글이 남아야 한다.
$back = Install-Setup $Previous '/UPDATE=0'
if ($back.version -ne $env:LATEST.TrimStart('v') -or @(Get-Json '/api/projects').name -notcontains $name) { throw '직전 버전으로 되돌린 뒤 지원서 보존 실패' }
$again = Install-Setup $Setup '/UPDATE=0'
if ($again.version -ne $version -or @(Get-Json '/api/projects').name -notcontains $name) { throw '되돌렸다가 다시 올라온 뒤 지원서 보존 실패' }
'직전 버전으로 되돌리기와 다시 올라오기 확인'

# 오래 업데이트하지 않은 PC. 직접 받은 설치 파일을 그 위에 실행한다.
if ($Oldest) {
  Uninstall-App
  Remove-Item -LiteralPath $data -Recurse -Force
  $old = Install-Setup $Oldest
  Add-Project '오래된 버전의 지원서'
  $new = Install-Setup $Setup '/UPDATE=0'
  if ($new.version -ne $version -or @(Get-Json '/api/projects').name -notcontains '오래된 버전의 지원서') { throw "$($old.version)에서 올라온 뒤 지원서 보존 실패" }
  Assert-Moved
  "$($old.version)에서 바로 올라오기 확인"
}
