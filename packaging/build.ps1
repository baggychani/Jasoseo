# 설치 파일 만들기: packaging\build.ps1 → dist\Jasoseorab-Setup-<버전>.exe
# Inno Setup 6과 Node.js가 필요하다. 커밋된 파일만 담으므로 개인 글과 설정은 들어가지 않는다.
# -TestRoot: 실제 자소서랍과 겹치지 않는 시험용(별도 폴더·포트·바로가기)을 만든다.
param([string]$TestRoot, [string]$TestVersion, [int]$TestPort = 4398)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$output = if ($TestRoot) { Join-Path $TestRoot "dist$TestVersion" } else { Join-Path $repo 'dist' }
$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
$utf8 = New-Object Text.UTF8Encoding($false)
$bom = New-Object Text.UTF8Encoding($true)

if (!$TestRoot -and (git -C $repo status --porcelain)) { throw '커밋하지 않은 변경이 있습니다.' }
$version = [regex]::Match([IO.File]::ReadAllText("$repo\public\app.js"), "APP_VERSION = '(\d+\.\d+\.\d+)'").Groups[1].Value
if ($TestVersion) { $version = $TestVersion }
if (!$version) { throw 'APP_VERSION을 읽지 못했습니다.' }

$work = Join-Path ([IO.Path]::GetTempPath()) ('jasoseorab-build-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $work 'stage'
New-Item -ItemType Directory -Force "$stage\runtime", "$work\packaging", $output | Out-Null
try {
  $files = git -C $repo -c core.quotePath=false ls-files | Where-Object {
    $_ -match '^(public/.+|[^/]+\.(js|ps1|vbs)|start\.bat|stop\.bat)$' -and $_ -ne 'install.ps1' }
  foreach ($file in $files) {
    $to = Join-Path $stage $file
    New-Item -ItemType Directory -Force (Split-Path -Parent $to) | Out-Null
    Copy-Item -LiteralPath (Join-Path $repo $file) -Destination $to
  }
  $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
  $signature = Get-AuthenticodeSignature $node
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=OpenJS Foundation') { throw 'node.exe 서명을 확인할 수 없습니다.' }
  if ((& $node -p process.arch) -ne 'x64') { throw 'x64용 Node.js가 필요합니다.' }
  Copy-Item -LiteralPath $node -Destination "$stage\runtime\node.exe"
  Copy-Item "$PSScriptRoot\THIRD-PARTY-NOTICES.txt" $stage
  Copy-Item "$PSScriptRoot\prepare.ps1", "$PSScriptRoot\jasoseorab.iss" "$work\packaging"
  [IO.File]::WriteAllText("$stage\installed.json", "{`"version`":`"$version`"}", $utf8)

  $defines = @("/DVersion=$version", "/DStage=$stage", "/DOutput=$output", "/DPack=$(if ($TestRoot) { 'lzma2/fast' } else { 'lzma2/max' })")
  if ($TestRoot) {
    foreach ($file in @(Get-ChildItem $stage -File) + @(Get-Item "$work\packaging\prepare.ps1")) {
      if ($file.Extension -notin '.js', '.ps1') { continue }
      $text = [IO.File]::ReadAllText($file.FullName).Replace('4321', "$TestPort").Replace('JasoseorabKeepAlive', "JasoseorabKeepAliveTest$TestPort").
        Replace('https://api.github.com/', "http://127.0.0.1:$($TestPort - 1)/").Replace('https://github.com/baggychani/Jasoseo/releases/', "http://127.0.0.1:$($TestPort - 1)/")
      if ($file.Name -eq 'launch.ps1') { $text = $text -replace '(?m)^\s*\[System\.Windows\.MessageBox\]::Show.*$', '  [IO.File]::AppendAllText("$logDir\error.txt", $message)' -replace '(?m)^if \(\$browser\).*$', '[IO.File]::AppendAllText("$logDir\opened.txt", $url)' -replace '(?m)^else \{ Start-Process.*$', '' }
      if ($file.Name -eq 'prepare.ps1') {
        # 시험용은 이 PC에서 실제로 쓰는 자소서랍을 찾거나 끄지 못하게 시험 폴더 안만 본다.
        $guard = 'if (!$Root -or '
        if (!$text.Contains($guard)) { throw '시험용 격리를 적용하지 못했습니다.' }
        $text = $text.Replace($guard, "if (!`$Root -or !`$Root.StartsWith('$TestRoot\') -or ")
      }
      if ($file.Name -eq 'server.js') {
        $text = $text.Replace("path.join(process.env.LOCALAPPDATA, 'Jasoseorab')", "path.join(ROOT, '..', '..', 'Jasoseorab')").
          Replace("path.join(process.env.LOCALAPPDATA, 'Jasoseol')", "path.join(ROOT, '..', '..', 'Jasoseol')")
      }
      [IO.File]::WriteAllText($file.FullName, $text, $(if ($file.Extension -eq '.ps1') { $bom } else { $utf8 }))
    }
    [IO.File]::WriteAllText("$stage\public\app.js", ([IO.File]::ReadAllText("$stage\public\app.js") -replace "APP_VERSION = '[^']+'", "APP_VERSION = '$version'"), $utf8)
    $notes = [IO.File]::ReadAllText("$stage\public\changes.json")
    [IO.File]::WriteAllText("$stage\public\changes.json", ([regex]::new('"version": "[^"]+"')).Replace($notes, '"version": "' + $version + '"', 1), $utf8)
    $defines += "/DLocalRoot=$TestRoot\Local", "/DDesktop=$TestRoot\Desktop", "/DStartup=$TestRoot\Startup", "/DPrograms=$TestRoot\Programs", '/DRegKey=no'
  }
  $iss = "$work\packaging\jasoseorab.iss"
  [IO.File]::WriteAllText($iss, [IO.File]::ReadAllText("$PSScriptRoot\jasoseorab.iss"), $bom)
  $prepare = "$work\packaging\prepare.ps1"
  [IO.File]::WriteAllText($prepare, [IO.File]::ReadAllText($prepare), $bom)
  & $iscc /Qp @defines $iss
  if ($LASTEXITCODE) { throw '설치 파일을 만들지 못했습니다.' }
  Get-Item "$output\Jasoseorab-Setup-$version.exe" | Select-Object FullName, Length
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force
}
