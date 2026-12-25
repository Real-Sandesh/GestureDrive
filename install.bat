@echo off
cd /d "%~dp0"
echo ===============================================
echo   GestureDrive - Python 3.14 Installer
echo ===============================================
py -3.14 -m pip install --upgrade pip || python -m pip install --upgrade pip
py -3.14 -m pip install -r desktop-controller\requirements.txt || python -m pip install -r desktop-controller\requirements.txt
if errorlevel 1 goto fail
echo.
echo Installation complete.
echo Run run.bat to start GestureDrive.
pause
exit /b 0
:fail
echo.
echo Installation failed. Check the error above.
pause
exit /b 1
