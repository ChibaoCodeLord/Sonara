@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo Run Install_Dependencies.bat first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" run_demo.py --prepare-cnn --checkpoint "checkpoints/qbh_final_v7_train_outputs-4.zip"
set "PREP_EXIT=%ERRORLEVEL%"
if "%PREP_EXIT%"=="0" (
  echo Done. Start Sonara, or refresh the library in the running demo.
) else (
  echo Preparation failed. See the error above.
)
pause
exit /b %PREP_EXIT%
