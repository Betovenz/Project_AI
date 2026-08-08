@echo off
setlocal
title Blue Viral Beta - Development Server

cd /d "%~dp0"

where npm.cmd >nul 2>&1
if errorlevel 1 (
  echo [Blue Viral] npm was not found. Please install Node.js and try again.
  pause
  exit /b 1
)

echo [Blue Viral] Starting web app and Local Bridge...
echo [Blue Viral] Project: %CD%
echo.

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-dev.ps1"

echo.
echo [Blue Viral] Development server stopped.
pause
endlocal
