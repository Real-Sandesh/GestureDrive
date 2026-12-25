@echo off
cd /d "%~dp0"
py -3.14 main.py %* || python main.py %*
pause
