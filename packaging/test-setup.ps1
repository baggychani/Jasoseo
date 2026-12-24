# 배포 자동화가 쓰는 시험: 이전 버전을 설치해 글을 쓴 다음, 자동 업데이트와 같은 방법으로 새 설치 파일을 실행한다.
# 실제 설치 위치와 4321 포트를 쓰므로 GitHub Actions 밖에서는 실행하지 않는다.
param([Parameter(Mandatory)][string]$Previous, [Parameter(Mandatory)][string]$Setup)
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
function Install-Setup($File, $Mode = '/UPDATE=1') {
  # -Wait는 설치 뒤 계속 켜져 있는 서버까지 기다리므로 쓰지 않는다.
  $process = Start-Process (Resolve-Path $File).Path -WindowStyle Hidden -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', $Mode -PassThru
  $null = $process.Handle
  if (!$process.WaitForExit(180000)) { throw "설치가 3분 안에 끝나지 않았습니다: $File" }
  if ($process.ExitCode) { throw "설치 실패(코드 $($process.ExitCode)): $File" }
  Wait-Server
}
function Wait-Server {
  foreach ($i in 1..60) {
    try { return Get-Json '/api/ping' } catch { Start-Sleep -Seconds 1 }
  }
  Get-Content "$env:LOCALAPPDATA\Programs\Jasoseol\logs\*" -ErrorAction SilentlyContinue | Out-Host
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
$app = "$env:LOCALAPPDATA\Programs\Jasoseol"
function Open-App { Start-Process "$env:SystemRoot\System32\wscript.exe" -ArgumentList "`"$app\hidden.vbs`" launch.ps1" }

$old = Install-Setup $Previous
"이전 버전 $($old.version) 실행 확인"
$name = '업데이트 시험 지원서'
$body = [Text.Encoding]::UTF8.GetBytes((@{ name = $name } | ConvertTo-Json))
$null = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url/api/projects" -ContentType 'application/json' -Body $body
if (@(Get-Json '/api/projects').name -notcontains $name) { throw '이전 버전에 지원서를 만들지 못했습니다.' }

# 옛 버전의 창을 열어 둔 채 업데이트한다. 옛 창의 제목은 새로고침할 때까지 그대로다.
$oldTitle = Get-Title
Open-App
Wait-Window 1 $oldTitle
Start-Sleep -Seconds 4
if ($old.version -ne $env:LATEST.TrimStart('v')) { throw '직전 정식 버전과 설치본이 다릅니다.' }
$expected = (Get-FileHash $Setup).Hash.ToLowerInvariant()
& node "$PSScriptRoot\apply-candidate.js" $Setup $expected
if ($LASTEXITCODE) { throw '이전 버전에서 업데이트를 실행하지 못했습니다.' }
$new = Wait-Server
if ($new.version -ne $version) { throw "새 버전이 아닙니다: $($new.version) (기대: $version)" }
if ($new.boot -eq $old.boot) { throw '서버가 다시 켜지지 않았습니다.' }
if (!$new.autoUpdate) { throw '새 버전에서 자동 업데이트가 꺼져 있습니다.' }
if (@(Get-Json '/api/projects').name -notcontains $name) { throw '업데이트한 뒤 지원서가 보이지 않습니다.' }
if (@(Get-Json '/changes.json')[0].version -ne $version) { throw '새로워진 점이 설치 파일에 없습니다.' }
"새 버전 $($new.version) 실행과 글 보존 확인"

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
$uninstaller = Get-ChildItem -LiteralPath $app -Filter 'unins*.exe' | Select-Object -First 1
if (!$uninstaller) { throw '제거 프로그램이 없습니다.' }
$uninstall = Start-Process -FilePath $uninstaller.FullName -WindowStyle Hidden -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -PassThru
$null = $uninstall.Handle
if (!$uninstall.WaitForExit(120000) -or $uninstall.ExitCode) { throw '제거 실패' }
if (!(Test-Path -LiteralPath "$env:LOCALAPPDATA\Jasoseol\config.json")) { throw '설정이 삭제됐습니다.' }
$again = Install-Setup $Setup
if ($again.version -ne $version -or @(Get-Json '/api/projects').name -notcontains $name) { throw '재설치 뒤 지원서 보존 실패' }
'제거·재설치와 설정 및 지원서 보존 확인'
