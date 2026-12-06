@echo off
cd /d "%~dp0"
node -v >nul 2>&1
if errorlevel 1 (
  echo Node.js est introuvable. Installez Node.js, puis relancez ce fichier.
  pause
  exit /b 1
)
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit((a===22 && b>=13)||a===23||a===24?0:1)"
if errorlevel 1 (
  echo Cette version de Node.js ne convient pas. Installez Node.js 22.13 a 24.
  pause
  exit /b 1
)
node tools\paquet\interface-locale.mjs
pause
