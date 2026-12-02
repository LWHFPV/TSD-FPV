@echo off
setlocal
cd /d "%~dp0"
py -3 "%~dp0tsd-device-bridge.py"
if errorlevel 1 (
  echo.
  echo TSD Device Bridge could not start. Check Python 3 and ADB installation.
  pause
)
endlocal
