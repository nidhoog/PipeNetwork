@echo off
setlocal
cd /d "%~dp0"
node.exe server.mjs --open
if errorlevel 1 pause
