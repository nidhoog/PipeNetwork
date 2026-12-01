@echo off
setlocal
if not exist "%~dp0build-compact\Run-CSV-Pipe-Release.cmd" (
  echo Build the C++ demo first. See README.md in this directory.
  pause
  exit /b 2
)
call "%~dp0build-compact\Run-CSV-Pipe-Release.cmd" %*
exit /b %ERRORLEVEL%
