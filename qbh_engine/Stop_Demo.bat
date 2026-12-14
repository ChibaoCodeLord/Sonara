@echo off
powershell -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:7860/api/shutdown' | Out-Null; Write-Host 'Demo da dung.' } catch { Write-Host 'Demo chua chay hoac da dung.' }"
