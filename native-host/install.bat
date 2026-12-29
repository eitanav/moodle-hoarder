@echo off
chcp 65001 >nul
setlocal EnableExtensions

echo ============================================
echo   Moodle Hoarder - one-time updater setup
echo ============================================
echo.

rem --- Paths (this folder) ---
set "HOSTDIR=%~dp0"
set "BATPATH=%HOSTDIR%mh_updater.bat"
set "JSONPATH=%HOSTDIR%com.moodle_hoarder.updater.json"

rem --- Sanity checks ---
where git >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Git was not found. Install it from https://git-scm.com/download/win
  echo and run install.bat again.
  pause
  exit /b 1
)
rem "where python" is not enough: on a clean Windows it finds a Microsoft Store shortcut.
call python -c "import sys; sys.exit(sys.version_info[0] != 3)" <nul >nul 2>nul
if errorlevel 1 py -3 -c "pass" <nul >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python 3 was not found. Install it from https://www.python.org/downloads/
  echo and run install.bat again.
  pause
  exit /b 1
)

rem --- Generate the native-messaging host manifest with an absolute path
rem     (JSON needs backslashes doubled) ---
set "ESCBAT=%BATPATH:\=\\%"
> "%JSONPATH%" echo {
>>"%JSONPATH%" echo   "name": "com.moodle_hoarder.updater",
>>"%JSONPATH%" echo   "description": "Moodle Hoarder updater",
>>"%JSONPATH%" echo   "path": "%ESCBAT%",
>>"%JSONPATH%" echo   "type": "stdio",
>>"%JSONPATH%" echo   "allowed_origins": [
>>"%JSONPATH%" echo     "chrome-extension://najfelnccehphphopjpgeomihocoinfk/"
>>"%JSONPATH%" echo   ]
>>"%JSONPATH%" echo }

set "FAILED="
if not exist "%JSONPATH%" set "FAILED=1"

rem --- Register for Chromium-based browsers (current user, no admin needed) ---
reg add "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.moodle_hoarder.updater" /ve /t REG_SZ /d "%JSONPATH%" /f >nul
if errorlevel 1 set "FAILED=1"
reg add "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.moodle_hoarder.updater" /ve /t REG_SZ /d "%JSONPATH%" /f >nul
if errorlevel 1 set "FAILED=1"
reg add "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.moodle_hoarder.updater" /ve /t REG_SZ /d "%JSONPATH%" /f >nul
if errorlevel 1 set "FAILED=1"

if defined FAILED (
  echo.
  echo [ERROR] The updater was NOT installed. Check that this folder is not
  echo read-only and run install.bat again.
  pause
  exit /b 1
)

echo Installed the updater host:
echo   "%JSONPATH%"
echo.
echo NEXT:
echo   1) Fully close and reopen your browser (so it picks up the host).
echo   2) Open Moodle Hoarder. When an update is available, click
echo      "Update now" - it will pull the new version, then click "Reload".
echo.
pause
