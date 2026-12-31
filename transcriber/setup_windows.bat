@echo off
setlocal
cd /d "%~dp0"

set "MH_BASE=py -3"
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>nul
if errorlevel 1 (
  set "MH_BASE=call python"
  call python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>nul
)
if errorlevel 1 (
  echo Python 3.10 or newer was not found.
  echo Install it from https://www.python.org/downloads/ and run this file again.
  goto :err
)

%MH_BASE% -m venv .venv
if errorlevel 1 goto :err
set "MH_PY=.venv\Scripts\python.exe"
rem Upgrade packaging tools too: a stale setuptools/_distutils_hack leaves a
rem broken distutils-precedence.pth that crashes every python call at startup
rem (site addpackage AttributeError / UnicodeDecodeError on non-UTF-8 locales).
%MH_PY% -m pip install --upgrade pip setuptools wheel
if errorlevel 1 goto :err
%MH_PY% -m pip install -r requirements.txt
if errorlevel 1 goto :err

echo.
echo Setup complete. Run run_web_windows.bat to start Moodle Hoarder Transcriber.
exit /b 0

:err
echo.
echo Setup failed. Make sure Python 3.10 or newer is installed and that you are online.
pause
exit /b 1
