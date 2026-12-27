@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:7860/api/state' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  start "" "http://127.0.0.1:7860"
  exit /b 0
)
if not exist ".venv\Scripts\python.exe" (
  echo Run Install_Dependencies.bat once before starting Sonara.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" run_demo.py
if errorlevel 1 pause
