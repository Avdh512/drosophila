@echo off
setlocal
cd /d "%~dp0\.."
echo Flyhunt local server
echo   http://localhost:8000/flyhunt/
echo Press Ctrl+C to stop.
start "" "http://localhost:8000/flyhunt/"
python -m http.server 8000
