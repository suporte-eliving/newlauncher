@echo off
setlocal
set "ROOT=%~dp0"
set "PYTHONPATH=%ROOT%src"
if exist "%ROOT%.venv\Scripts\python.exe" (
    "%ROOT%.venv\Scripts\python.exe" -m newlauncher_installer %*
    exit /b %ERRORLEVEL%
)
if exist "%ROOT%dist\NewLauncherInstaller.exe" (
    "%ROOT%dist\NewLauncherInstaller.exe" %*
    exit /b %ERRORLEVEL%
)
python -m newlauncher_installer %*
exit /b %ERRORLEVEL%
