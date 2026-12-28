@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

docker info >nul 2>&1
if errorlevel 1 (
  echo [LOI] Docker Desktop chua chay! Hay mo Docker Desktop va doi trang thai Running roi thu lai.
  pause
  exit /b 1
)

echo [Sonara Docker] Dang kiem tra ho tro NVIDIA GPU trong Docker...
docker run --rm --gpus all nvidia/cuda:12.6.0-base-ubuntu22.04 nvidia-smi >nul 2>&1
if not errorlevel 1 (
  echo [OK] Bat che do CUDA GPU cho QBH AI Engine.
  docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
) else (
  echo [INFO] Khong thay GPU passthrough, chay che do CPU mac dinh.
  docker compose up -d
)

if errorlevel 1 (
  echo [LOI] Khoi dong Docker Compose that bai.
  pause
  exit /b 1
)

echo.
echo ======================================================
echo   Sonara Docker da khoi dong!
echo   - Frontend : http://localhost:5173
echo   - Backend  : http://localhost:5000/api/v1/health
echo   - QBH AI   : http://localhost:7860/health
echo ======================================================
echo (QBH AI can ~30-90 giay de nap 997 bai hat vao RAM/GPU)
pause
