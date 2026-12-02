@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CET Vocabulary Exam - Server

echo.
echo   ============================================================
echo      CET-4 / CET-6 Vocabulary Exam  -  Local Server
echo   ============================================================
echo.

if not exist "%~dp0server.js" (
  echo   [ERROR] server.js not found in this folder.
  echo   Please keep all files together.
  echo.
  pause
  exit /b 1
)

set "NODE=node"
where node >nul 2>nul
if not errorlevel 1 goto run
if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if exist "%ProgramFiles%\nodejs\node.exe" goto run
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" goto run
if exist "%LocalAppData%\Programs\nodejs\node.exe" set "NODE=%LocalAppData%\Programs\nodejs\node.exe"
if exist "%LocalAppData%\Programs\nodejs\node.exe" goto run

echo   [ERROR] Node.js not found on this computer.
echo.
echo   Please install Node.js LTS from https://nodejs.org
echo   then double-click this file again.
echo.
pause
exit /b 1

:run
if not defined NO_BROWSER start "" cmd /c "timeout /t 3 >nul & start http://localhost:8080/admin"
"%NODE%" "%~dp0server.js"
echo.
echo   ------------------------------------------------------------
echo   Server stopped. Press any key to close this window.
pause >nul
