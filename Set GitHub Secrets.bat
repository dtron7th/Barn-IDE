@echo off
rem Sets the GitHub secrets for the Barn IDE build (run once). See scripts\set-github-secrets.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\set-github-secrets.ps1"
echo.
pause
