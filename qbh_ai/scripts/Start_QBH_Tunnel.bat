@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."

set "CF_EXE=C:\Program Files (x86)\cloudflared\cloudflared.exe"
if not exist "%CF_EXE%" (
  for %%I in (cloudflared.exe) do set "CF_EXE=%%~$PATH:I"
)
if not exist "%CF_EXE%" (
  echo [LOI] Khong tim thay cloudflared.exe. Hay cai dat bang: winget install Cloudflare.cloudflared
  pause
  exit /b 1
)

powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:7860/api/state' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  if not exist ".venv\Scripts\python.exe" (
    echo [LOI] Chua co .venv trong qbh_ai. Hay chay scripts\Install_Dependencies.bat truoc.
    pause
    exit /b 1
  )
  echo [1/2] Dang khoi dong QBH AI Engine (catalog + cuda + v8_sota)...
  start "Sonara QBH AI" cmd /k ""%CD%\.venv\Scripts\python.exe" -u run_demo.py --no-browser --corpus catalog --device cuda --search-mode v8_sota --checkpoint checkpoints/qbh_final_v8_finetune_best.pth"
  echo Dang cho http://127.0.0.1:7860 san sang (khoang 60-90s)...
  :wait_loop
  timeout /t 5 /nobreak >nul
  powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:7860/api/state' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
  if errorlevel 1 goto wait_loop
) else (
  echo [1/2] QBH AI Engine da san sang tai http://127.0.0.1:7860
)

echo.
echo [2/2] Dang mo Cloudflare Quick Tunnel toi http://127.0.0.1:7860 ...
echo Hay copy link https://xxxx.trycloudflare.com ben duoi va dan vao bien QBH_SERVICE_URL tren Render!
echo.
"%CF_EXE%" tunnel --url http://127.0.0.1:7860
if errorlevel 1 pause
