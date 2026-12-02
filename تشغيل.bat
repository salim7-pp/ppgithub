@echo off
cd /d "%~dp0"
title GH Builder
where node >nul 2>nul || (echo [!] Node.js is not installed: https://nodejs.org & pause & exit /b)
node server.js
pause
