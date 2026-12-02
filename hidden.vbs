' Jasoseol: run a PowerShell script with no window at all (not even a flash).
' Usage: wscript.exe hidden.vbs keep-alive.ps1
' powershell -WindowStyle Hidden alone can still leave a console window open, so start it through this.
' (ASCII only: wscript reads this file in the system code page)
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(root, WScript.Arguments(0))
sh.CurrentDirectory = root
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & script & """", 0, False
