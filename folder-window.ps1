param(
  [Parameter(Mandatory)][ValidateSet('pick','open','reveal')][string]$Mode,
  [string]$Target
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

if ($Mode -eq 'pick') {
  Add-Type -AssemblyName System.Windows.Forms
  # The system dialog needs an active owner even when the Node console is hidden.
  $owner = New-Object System.Windows.Forms.Form -Property @{
    TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen'
  }
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  try {
    $dialog.Description = '자소서 데이터를 둘 동기화 폴더'
    $owner.Show()
    $owner.Activate()
    if ($dialog.ShowDialog($owner) -eq 'OK') { $dialog.SelectedPath }
  } finally {
    $dialog.Dispose()
    $owner.Dispose()
  }
  return
}

$path = (Get-Item -LiteralPath $Target -Force).FullName
$folder = if ($Mode -eq 'reveal') { [IO.Path]::GetDirectoryName($path) } else { $path }
if (-not [IO.Directory]::Exists($folder)) { throw 'Folder not found' }
$shell = New-Object -ComObject Shell.Application
if ($Mode -eq 'reveal') {
  Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('/select,"{0}"' -f $path) -WindowStyle Normal
} else {
  $shell.Open($folder)
}

# Explorer may reuse a window, so the launcher PID and the window title are unreliable.
Add-Type -Namespace Jaso -Name ExplorerWindow -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hwnd, int index);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
'@
$timer = [Diagnostics.Stopwatch]::StartNew()
do {
  foreach ($window in $shell.Windows()) {
    try {
      if ($window.FullName -notlike '*\explorer.exe') { continue }
      $current = $window.Document.Folder.Self.Path
      if (-not $current -or $current.TrimEnd('\') -ne $folder.TrimEnd('\')) { continue }
      $hwnd = [IntPtr]$window.HWND
    } catch { continue } # A tab can close or navigate during enumeration.
    if ($hwnd -eq [IntPtr]::Zero) { continue }
    if ([Jaso.ExplorerWindow]::IsIconic($hwnd)) { [void][Jaso.ExplorerWindow]::ShowWindow($hwnd, 9) }
    if ([Jaso.ExplorerWindow]::GetForegroundWindow() -eq $hwnd) { return }
    if ([Jaso.ExplorerWindow]::SetForegroundWindow($hwnd)) { return }
    # Windows may deny keyboard focus to a background process. Raise only the
    # requested window without leaving it pinned or undoing an existing pin.
    if (([Jaso.ExplorerWindow]::GetWindowLong($hwnd, -20) -band 8) -eq 0) {
      $flags = 0x13 # NOSIZE | NOMOVE | NOACTIVATE
      try { [void][Jaso.ExplorerWindow]::SetWindowPos($hwnd, [IntPtr](-1), 0, 0, 0, 0, $flags) }
      finally { [void][Jaso.ExplorerWindow]::SetWindowPos($hwnd, [IntPtr](-2), 0, 0, 0, 0, $flags) }
    }
    return
  }
  Start-Sleep -Milliseconds 100
} while ($timer.ElapsedMilliseconds -lt 3000)
