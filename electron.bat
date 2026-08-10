@echo off
setlocal
title Blue Viral Beta - App Window

cd /d "%~dp0"

where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo [Blue Viral] npm was not found. Please install Node.js and try again.
  pause
  exit /b 1
)

echo [Blue Viral] Starting Blue Viral as an app window (Bridge + web app + Chrome)...
echo [Blue Viral] Project: %CD%
echo.

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-app.ps1"

echo.
echo [Blue Viral] App window closed — background services stopped.
pause
endlocal
