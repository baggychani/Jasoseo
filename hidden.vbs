' Jasoseorab: run a PowerShell script with no window at all (not even a flash).
' Usage: wscript.exe hidden.vbs keep-alive.ps1
' An optional second argument is passed on to the script (launch.ps1 -NewWindow).
' powershell -WindowStyle Hidden alone can still leave a console window open, so start it through this.
' (ASCII only: wscript reads this file in the system code page)
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(root, WScript.Arguments(0))
extra = ""
If WScript.Arguments.Count > 1 Then extra = " " & WScript.Arguments(1)
sh.CurrentDirectory = root
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & script & """" & extra, 0, False
