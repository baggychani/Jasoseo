# 자소서랍 — PDF 첫 페이지를 JPG 미리보기로 (Windows에 들어 있는 PDF 렌더러 Windows.Data.Pdf 사용, 설치할 것 없음)
# 사용: powershell -File thumbs.ps1 <jobs.json>   jobs.json = [{ "src": "원본.pdf", "dst": "미리보기.jpg" }, ...]
# server.js가 창 없이(windowsHide) 부름. 한 번에 여러 개를 처리해서 PowerShell을 매번 새로 띄우지 않음
param([string]$jobs, [int]$width = 520)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]

$ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asOp = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$asAct = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Wait-Op($op, [Type]$t) { $task = $asOp.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }
function Wait-Act($op) { $task = $asAct.Invoke($null, @($op)); $null = $task.Wait(-1) }

$list = Get-Content -LiteralPath $jobs -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($j in @($list)) {
  try {
    $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($j.src)) ([Windows.Storage.StorageFile])
    $doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    $number = if ($j.page) { [int]$j.page } else { 1 }
    if ($number -lt 1 -or $number -gt $doc.PageCount) { throw 'Invalid page number' }
    $page = $doc.GetPage([uint32]($number - 1))
    $tmp = "$($j.dst).tmp"
    $mem = $inputStream = $outputStream = $null
    try {
      $opt = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      if ($j.page) {
        # A full page is limited on its longer edge, including landscape scans.
        $size = $page.Size
        $scale = 2400.0 / [Math]::Max([double]$size.Width, [double]$size.Height)
        $opt.DestinationWidth = [uint32][Math]::Max(1.0, [Math]::Round($size.Width * $scale))
        $opt.DestinationHeight = [uint32][Math]::Max(1.0, [Math]::Round($size.Height * $scale))
      } else {
        $opt.DestinationWidth = [uint32]$width
      }
      $opt.BitmapEncoderId = [Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId
      $mem = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      Wait-Act ($page.RenderToStreamAsync($mem, $opt))
      $inputStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($mem.GetInputStreamAt(0))
      $outputStream = [System.IO.File]::Create($tmp)
      $inputStream.CopyTo($outputStream)
    } finally {
      if ($outputStream) { $outputStream.Dispose() }
      if ($inputStream) { $inputStream.Dispose() }
      if ($mem) { $mem.Dispose() }
      $page.Dispose()
    }
    Move-Item -LiteralPath $tmp -Destination $j.dst -Force
    if ($j.page) { Write-Output "pages`t$([System.IO.Path]::GetFileName($j.dst))`t$($doc.PageCount)" }
    Write-Output "ok`t$($j.dst)"
  } catch {
    Write-Output "fail`t$($j.src)`t$($_.Exception.Message)"
  }
}
