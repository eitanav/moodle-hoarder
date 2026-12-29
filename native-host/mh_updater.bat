@echo off
call python -c "import sys; sys.exit(sys.version_info[0] != 3)" <nul >nul 2>nul
if errorlevel 1 goto :use_py
python "%~dp0mh_updater.py" %* & exit /b
:use_py
py -3 "%~dp0mh_updater.py" %* & exit /b

::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::::
:: Launcher for the Moodle Hoarder native messaging host. Chrome invokes this
:: and talks to it over stdio. It just hands control to the Python host.
:: Uses "python" when it is a real Python 3 (on a clean Windows it is only a
:: shortcut to the Microsoft Store), otherwise the "py" launcher.
:: "exit /b" is on the same line on purpose: the update replaces this very
:: file, and cmd must not go on reading it afterwards.
