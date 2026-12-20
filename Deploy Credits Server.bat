@echo off
rem Deploys the Barn IDE credits server to Firebase. See server\README.md
cd /d "%~dp0server"
where node >nul 2>nul || (echo Node.js is needed. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
echo.
echo Barn IDE credits server
echo.
call npx -y firebase-tools@16 login
set /p PROJECT=Firebase project ID (for example barn-ide): 
call npx -y firebase-tools@16 use %PROJECT%
if errorlevel 1 (echo That project ID was not found in your Firebase account. & pause & exit /b 1)
pushd functions
call npm install --no-audit --no-fund
popd
set /p SECRETS=Set the Anthropic key and webhook password now? Only needed the first time (y/n): 
if /i "%SECRETS%"=="y" (
  echo Paste your Anthropic API key when asked:
  call npx -y firebase-tools@16 functions:secrets:set ANTHROPIC_API_KEY
  echo Type the webhook password you will also give RevenueCat:
  call npx -y firebase-tools@16 functions:secrets:set REVENUECAT_WEBHOOK_AUTH
)
call npx -y firebase-tools@16 deploy --only functions,firestore:rules
echo.
echo Done. The function URLs are listed above. Give RevenueCat the one that ends in /revenuecat.
pause
