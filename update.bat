@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   Moodle Hoarder - update from GitHub (main)
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 goto :no_git
rem This folder must be the top of its own clone. If it only sits inside some
rem other git repository, the reset below would overwrite THAT repository.
set "MH_REPO=1"
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 set "MH_REPO="
for /f "delims=" %%p in ('git rev-parse --show-prefix 2^>nul') do set "MH_REPO="
if not defined MH_REPO goto :not_a_clone

rem Keep the colon lines at this position. The update replaces this file while an
rem older copy of it is running, and cmd then goes on reading right here.
:::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::
:::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::
echo Fetching latest from GitHub...
git fetch origin
if errorlevel 1 goto :fetch_failed
echo.
rem Everything from the reset on stays inside one block: cmd reads a whole block
rem before running it, so replacing this file does not matter any more.
(
  echo Forcing local files to EXACTLY match GitHub main...
  echo ^(your own edits to extension files, if any, are kept in "git stash"^)
  git -c user.name=update.bat -c user.email=update@localhost stash push -m "before update.bat" >nul 2>&1
  git reset --hard origin/main
  if errorlevel 1 (
    echo.
    echo [ERROR] Could not replace the files. Close the transcriber window and any
    echo other program that uses this folder, then run update.bat again.
    echo.
    pause
    exit /b 1
  )
  echo.
  echo --------------------------------------------
  echo Updated. Installed version is now:
  findstr /C:"\"version\"" manifest.json
  echo --------------------------------------------
  echo.
  echo NEXT: open chrome://extensions and click the RELOAD icon
  echo on Moodle Hoarder ^(or Remove + Load unpacked if it still looks old^).
  echo.
  pause
  exit /b 0
)

:no_git
echo [ERROR] Git is not installed, or is not on PATH.
echo Install it from https://git-scm.com/download/win and run update.bat again.
echo.
pause
exit /b 1

:fetch_failed
echo.
echo [ERROR] Could not download from GitHub. Nothing was changed.
echo Check your internet connection and run update.bat again.
echo.
pause
exit /b 1

:not_a_clone
echo [ERROR] This folder is NOT a git clone of Moodle Hoarder. Git says:
git rev-parse --show-toplevel
echo.
echo You probably downloaded a ZIP instead of cloning. To fix once:
echo   1) Delete this folder.
echo   2) Open CMD where you want it and run:
echo        git clone https://github.com/eitanav/moodle-hoarder.git
echo   3) In chrome://extensions load the new folder (Load unpacked).
echo   4) From then on just double-click this update.bat.
echo.
pause
exit /b 1
