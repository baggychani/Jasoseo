@echo off
chcp 65001 >nul
rem 서버와 감시자를 끔 (다음 로그인 때 또는 start.bat으로 다시 켜짐)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"
set "result=%errorlevel%"
pause
exit /b %result%
