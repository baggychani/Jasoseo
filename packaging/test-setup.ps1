# 배포 자동화가 쓰는 시험: 이전 버전을 설치해 글을 쓴 다음, 자동 업데이트와 같은 방법으로 새 설치 파일을 실행한다.
# 실제 설치 위치와 4321 포트를 쓰므로 GitHub Actions 밖에서는 실행하지 않는다.
param([Parameter(Mandatory)][string]$Previous, [Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'GitHub Actions에서만 실행합니다. 이 PC의 자소설을 덮어쓰지 않도록 멈췄습니다.' }
$url = 'http://127.0.0.1:4321'
$text = [IO.File]::ReadAllText("$PSScriptRoot\..\public\app.js")
$version = [regex]::Match($text, "APP_VERSION = '(\d+\.\d+\.\d+)'").Groups[1].Value

function Get-Json($Path) {
  # PowerShell 5.1이 한글을 깨뜨리지 않게 바이트로 받아 푼다.
  $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 -Uri ($url + $Path)
  $value = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
  $value # 5.1은 배열을 한 덩어리로 내보내므로 변수에 담아 푼다.
}
function Install-Setup($File) {
  # -Wait는 설치 뒤 계속 켜져 있는 서버까지 기다리므로 쓰지 않는다.
  $process = Start-Process (Resolve-Path $File).Path -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/UPDATE=1' -PassThru
  $null = $process.Handle
  if (!$process.WaitForExit(180000)) { throw "설치가 3분 안에 끝나지 않았습니다: $File" }
  if ($process.ExitCode) { throw "설치 실패(코드 $($process.ExitCode)): $File" }
  foreach ($i in 1..60) {
    try { return Get-Json '/api/ping' } catch { Start-Sleep -Seconds 1 }
  }
  Get-Content "$env:LOCALAPPDATA\Programs\Jasoseol\logs\*" -ErrorAction SilentlyContinue | Out-Host
  throw "설치했지만 자소설이 켜지지 않습니다: $File"
}

$old = Install-Setup $Previous
"이전 버전 $($old.version) 실행 확인"
$name = '업데이트 시험 지원서'
$body = [Text.Encoding]::UTF8.GetBytes((@{ name = $name } | ConvertTo-Json))
$null = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url/api/projects" -ContentType 'application/json' -Body $body
if (@(Get-Json '/api/projects').name -notcontains $name) { throw '이전 버전에 지원서를 만들지 못했습니다.' }

$new = Install-Setup $Setup
if ($new.version -ne $version) { throw "새 버전이 아닙니다: $($new.version) (기대: $version)" }
if ($new.boot -eq $old.boot) { throw '서버가 다시 켜지지 않았습니다.' }
if (!$new.autoUpdate) { throw '새 버전에서 자동 업데이트가 꺼져 있습니다.' }
if (@(Get-Json '/api/projects').name -notcontains $name) { throw '업데이트한 뒤 지원서가 보이지 않습니다.' }
if (@(Get-Json '/changes.json')[0].version -ne $version) { throw '새로워진 점이 설치 파일에 없습니다.' }
"새 버전 $($new.version) 실행과 글 보존 확인"
