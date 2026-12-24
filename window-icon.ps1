# 자소서랍 창을 찾고, 그 창의 작업표시줄 아이콘을 지정한다. launch.ps1이 불러 쓴다.
# -Apply: 지금 열려 있는 자소서랍 창 모두에 지정한다. 창이 새로 연결될 때마다 server.js가 실행하므로
#         업데이트 전부터 열려 있던 창이나 Chrome에서 직접 연 앱 창도 빠지지 않는다.
# 그대로 두면 Chrome이 16픽셀 파비콘을 늘려 써서 흐리게 보인다. WM_SETICON으로 바꾼 아이콘은
# 지정한 프로세스가 끝나거나 파비콘이 다시 그려지면 사라지므로, 창 속성으로 지정한다.
# 이 창을 작업표시줄에 고정하면 $command가 실행된다. $id가 다르면 작업표시줄에서 따로 묶인다.
# -MovePins <옛 프로그램 폴더>: 작업표시줄에 고정한 아이콘이 옛 폴더 대신 이 폴더를 실행하게 고친다.
param([switch]$Apply, [string]$MovePins)
$appRoot = $PSScriptRoot

Add-Type -Namespace Jaso -Name AppWindow -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr hwnd, out int processId);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
'@

# 같은 브라우저 프로세스에 일반 창과 앱 창이 함께 있어 MainWindowHandle만으로는 찾을 수 없다.
# 이름을 바꾸기 전에 열어 둔 창은 제목이 아직 '자소설'이다.
function Find-JasoseorabWindow($skip = @()) {
  foreach ($title in '자소서랍', '자소설') {
    $handle = [IntPtr]::Zero
    while (($handle = [Jaso.AppWindow]::FindWindowEx([IntPtr]::Zero, $handle, 'Chrome_WidgetWin_1', $title)) -ne [IntPtr]::Zero) {
      if ($handle -in $skip -or -not [Jaso.AppWindow]::IsWindowVisible($handle)) { continue }
      $processId = 0
      [void][Jaso.AppWindow]::GetWindowThreadProcessId($handle, [ref]$processId)
      $owner = Get-Process -Id $processId -ErrorAction SilentlyContinue
      if ($owner.ProcessName -in 'chrome', 'msedge') { return $handle }
    }
  }
  return [IntPtr]::Zero
}

function Set-TaskbarIcon($target, [string]$icon, [string]$id, [string]$name, [string]$command) {
  Add-Type -Namespace Jaso -Name TaskbarIcon -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, Pack = 4)] public struct Key { public Guid Format; public int Id; }
[StructLayout(LayoutKind.Sequential)] public struct Value { public short Type, A, B, C; public IntPtr Text, D; }
[ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPropertyStore {
  void GetCount(out int count);
  void GetAt(int index, out Key key);
  void GetValue(ref Key key, out Value value);
  void SetValue(ref Key key, ref Value value);
  void Commit();
}
[DllImport("shell32.dll", PreserveSig = false, CharSet = CharSet.Unicode)]
static extern void SHGetPropertyStoreFromParsingName(string path, IntPtr context, int flags, ref Guid type, out IPropertyStore store);
[DllImport("shell32.dll", PreserveSig = false)]
static extern void SHGetPropertyStoreForWindow(IntPtr window, ref Guid type, out IPropertyStore store);
public static void Set(IntPtr window, string icon, string id, string name, string command) {
  Guid type = typeof(IPropertyStore).GUID;
  IPropertyStore store;
  SHGetPropertyStoreForWindow(window, ref type, out store);
  Write(store, icon, id, name, command);
}
public static void SetLink(string path, string icon, string id, string name, string command) {
  Guid type = typeof(IPropertyStore).GUID;
  IPropertyStore store;
  SHGetPropertyStoreFromParsingName(path, IntPtr.Zero, 2, ref type, out store); // GPS_READWRITE
  try { Write(store, icon, id, name, command); }
  finally { Marshal.FinalReleaseComObject(store); }
}
static void Write(IPropertyStore store, string icon, string id, string name, string command) {
  // System.AppUserModel의 RelaunchCommand, RelaunchIconResource, RelaunchDisplayNameResource, ID.
  // 작업표시줄은 ID가 바뀔 때 아이콘을 다시 읽으므로 ID를 마지막에 쓴다.
  int[] keys = { 2, 3, 4, 5 };
  string[] texts = { command, icon + ",0", name, id };
  for (int i = 0; i < keys.Length; i++) {
    Key key = new Key { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = keys[i] };
    Value value = new Value { Type = 31, Text = Marshal.StringToCoTaskMemUni(texts[i]) }; // VT_LPWSTR
    try { store.SetValue(ref key, ref value); }
    finally { Marshal.FreeCoTaskMem(value.Text); }
  }
  store.Commit();
}
'@
  if ($target -is [string]) { [Jaso.TaskbarIcon]::SetLink($target, $icon, $id, $name, $command) }
  else { [Jaso.TaskbarIcon]::Set([IntPtr]$target, $icon, $id, $name, $command) }
}

function Set-JasoseorabIcon($handle) {
  # 아이콘을 바꾸지 못해도 자소서랍은 그대로 열려야 한다.
  try {
    $command = "`"$env:SystemRoot\System32\wscript.exe`" `"$(Join-Path $appRoot 'hidden.vbs')`" launch.ps1"
    # Windows는 경로가 같으면 옛 그림을 계속 보여 줄 수 있다. 그림을 바꿀 때는 파일 이름의 번호도 올린다.
    Set-TaskbarIcon $handle (Join-Path $appRoot 'public\app-3.ico') 'Jasoseorab' '자소서랍' $command
  } catch {
    Add-Content -LiteralPath (Join-Path $appRoot 'logs\server.log') -Value "$(Get-Date -Format s) [window-icon] 작업표시줄 아이콘 지정 실패: $($_.Exception.Message)" -Encoding utf8 -ErrorAction SilentlyContinue
  }
}

if ($Apply) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $done = @()
  do {
    while (($handle = Find-JasoseorabWindow $done) -ne [IntPtr]::Zero) { Set-JasoseorabIcon $handle; $done += $handle }
    if ($done) { break }
    Start-Sleep -Milliseconds 200
  } while ($timer.Elapsed.TotalSeconds -lt 5)
}

if ($MovePins) {
  $ErrorActionPreference = 'Stop'
  # WScript.Shell은 시스템 언어가 한국어가 아니면 한글 이름의 바로가기를 저장하지 못한다.
  $shell = New-Object -ComObject Shell.Application
  $pins = "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
  foreach ($file in Get-ChildItem -LiteralPath $pins -Filter *.lnk -File -ErrorAction SilentlyContinue) {
    $link = $shell.Namespace($pins).ParseName($file.Name).GetLink
    if (!$link.Arguments.ToLowerInvariant().Contains("$MovePins\".ToLowerInvariant())) { continue }
    $icon = Join-Path $appRoot 'public\app-3.ico'
    $link.Arguments = "`"$(Join-Path $appRoot 'hidden.vbs')`" launch.ps1"
    $link.WorkingDirectory = $appRoot
    $link.SetIconLocation($icon, 0)
    $link.Save()
    # 창과 고정한 아이콘의 이름표가 다르면 작업표시줄에 두 개로 나뉘어 보인다.
    Set-TaskbarIcon $file.FullName $icon 'Jasoseorab' '자소서랍' "`"$($link.Path)`" $($link.Arguments)"
  }
}
