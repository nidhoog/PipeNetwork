@echo off
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Serve this folder over loopback HTTP or HTTPS.
  pause
  exit /b 1
)
node "%~dp0serve.mjs"
pause
