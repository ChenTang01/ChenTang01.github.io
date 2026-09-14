@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Double-click to sync, or run sync-notes.cmd --check from a terminal.
rem All arguments are forwarded to the Python sync script.

pushd "%~dp0"
if errorlevel 1 (
    echo Could not open the website folder. 1>&2
    if "%~1"=="" pause
    exit /b 2
)

rem Keep Unicode note titles readable on Windows, including redirected output.
set "PYTHONUTF8=1"

py -3 -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>&1
if not errorlevel 1 (
    set "sync_python=py -3"
    goto run
)
python -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>&1
if not errorlevel 1 (
    set "sync_python=python"
    goto run
)
python3 -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>&1
if not errorlevel 1 (
    set "sync_python=python3"
    goto run
)

echo Python 3.8 or newer is required. Install Python and reopen this launcher. 1>&2
set "sync_exit_code=2"
goto finish

:run
%sync_python% "scripts\sync_notes.py" %*
set "sync_exit_code=%errorlevel%"

:finish
popd
if "%~1"=="" (
    echo.
    pause
)
exit /b %sync_exit_code%
