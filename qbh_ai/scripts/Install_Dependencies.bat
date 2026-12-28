@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
set "INSTALL_PYTHON="
if defined SONARA_PYTHON if exist "%SONARA_PYTHON%" set "INSTALL_PYTHON=%SONARA_PYTHON%"
if defined INSTALL_PYTHON goto install
if exist ".venv\Scripts\python.exe" set "INSTALL_PYTHON=%CD%\.venv\Scripts\python.exe"
if defined INSTALL_PYTHON goto install
for /f "delims=" %%P in ('py -3.12 -c "import sys; print(sys.executable)" 2^>nul') do set "INSTALL_PYTHON=%%P"
if defined INSTALL_PYTHON goto install
for /f "delims=" %%P in ('py -3.11 -c "import sys; print(sys.executable)" 2^>nul') do set "INSTALL_PYTHON=%%P"
if defined INSTALL_PYTHON goto install
for /f "delims=" %%P in ('py -3.10 -c "import sys; print(sys.executable)" 2^>nul') do set "INSTALL_PYTHON=%%P"
if defined INSTALL_PYTHON goto install
for /f "delims=" %%P in ('python -c "import sys; print(sys.executable)" 2^>nul') do set "INSTALL_PYTHON=%%P"
if not defined INSTALL_PYTHON (
  echo Install Python 3.12 64-bit from python.org, then run this file again.
  goto failed
)
:install
"%INSTALL_PYTHON%" install_dependencies.py
if errorlevel 1 goto failed
if /i not "%~1"=="--no-pause" pause
exit /b 0
:failed
echo Installation did not complete. Check Python 3.10-3.12 and your Internet connection.
if /i not "%~1"=="--no-pause" pause
exit /b 1
