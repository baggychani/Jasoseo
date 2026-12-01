@echo off
chcp 65001 >nul
rem 서버와 감시자를 끔 (다음 로그인 때 또는 start.bat으로 다시 켜짐)
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*keep-alive.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Get-NetTCPConnection -LocalPort 4321 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"
echo 자소서 작업실 서버를 껐습니다.
pause
