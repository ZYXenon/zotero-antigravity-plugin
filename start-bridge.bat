@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found. Please install Node.js 20+.
    pause
    exit /b 1
)

set "BRIDGE_SCRIPT=%~dp0bridge\server.mjs"
if not exist "%BRIDGE_SCRIPT%" (
    if defined ZOTERO_ANTIGRAVITY_HOME (
        set "BRIDGE_SCRIPT=%ZOTERO_ANTIGRAVITY_HOME%\bridge\server.mjs"
    )
)

if not exist "%BRIDGE_SCRIPT%" (
    echo [ERROR] Cannot find bridge\server.mjs.
    echo Run this script from the repository root, or set ZOTERO_ANTIGRAVITY_HOME to the repo directory.
    pause
    exit /b 1
)

echo Starting Zotero Antigravity Bridge on http://127.0.0.1:23199 ...
echo Script: %BRIDGE_SCRIPT%
node "%BRIDGE_SCRIPT%"
if errorlevel 1 (
    echo.
    echo [ERROR] Bridge server exited unexpectedly.
    pause
)
