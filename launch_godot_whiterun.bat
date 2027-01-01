@echo off
title Living Whiterun World (Godot 4)
cd /d "%~dp0"
echo Starting Living Whiterun World (Godot 4 Edition)...
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://localhost:3000/api/whiterun/state' | Out-Null; Write-Host 'Cognitive server already running on port 3000.' } catch { Write-Host 'Launching node server.js on port 3000...'; Start-Process -FilePath 'node' -ArgumentList 'server.js' -WindowStyle Minimized; Start-Sleep -Seconds 2 }"
start "" "%~dp0tools\godot\Godot_v4.8-stable_win64.exe" --path "%~dp0godot_whiterun"
