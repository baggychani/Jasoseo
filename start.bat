@echo off
rem 바탕화면의 "자소서 작업실" 바로가기와 같음: 서버가 꺼져 있으면 켜고 앱 창 열기
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launch.ps1"
