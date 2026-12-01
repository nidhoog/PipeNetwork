@echo off
setlocal
cd /d "%~dp0"
python.exe viewer.py
if errorlevel 1 pause
