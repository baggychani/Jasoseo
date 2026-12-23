# 자소설 창의 작업표시줄 아이콘을 app.ico로 지정한다.
# 그대로 두면 Chrome이 16픽셀 파비콘을 늘려 써서 흐리게 보인다. WM_SETICON으로 바꾼 아이콘은
# 지정한 프로세스가 끝나거나 파비콘이 다시 그려지면 사라지므로, 창 속성으로 지정한다.
# 이 창을 작업표시줄에 고정하면 $command가 실행된다. $id가 다르면 작업표시줄에서 따로 묶인다.
function Set-TaskbarIcon([IntPtr]$window, [string]$icon, [string]$id, [string]$name, [string]$command) {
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
[DllImport("shell32.dll", PreserveSig = false)]
static extern void SHGetPropertyStoreForWindow(IntPtr window, ref Guid type, out IPropertyStore store);
public static void Set(IntPtr window, string icon, string id, string name, string command) {
  Guid type = typeof(IPropertyStore).GUID;
  IPropertyStore store;
  SHGetPropertyStoreForWindow(window, ref type, out store);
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
  [Jaso.TaskbarIcon]::Set($window, $icon, $id, $name, $command)
}
