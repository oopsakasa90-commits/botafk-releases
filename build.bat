@echo off
cd /d "%~dp0"
where npm >nul 2>nul || (echo Chua cai Node.js 22 tro len: https://nodejs.org & pause & exit /b 1)
set CSC_IDENTITY_AUTO_DISCOVERY=false

rem ban cai cu co the bi hong: xoa het va cai lai tu dau
echo Dang don thu muc cu...
if exist dist rmdir /s /q dist
if exist node_modules rmdir /s /q node_modules
if exist package-lock.json del /q package-lock.json
if exist node_modules goto :locked

call npm install || goto :repair
node -e "require('source-map');require('electron-builder')" || goto :repair
goto :build

:repair
echo Cai dat loi, xoa cache npm va thu lai...
if exist node_modules rmdir /s /q node_modules
if exist package-lock.json del /q package-lock.json
call npm cache clean --force
call npm install || goto :fail
node -e "require('source-map');require('electron-builder')" || goto :broken

:build
call npm run dist || goto :fail
if not exist "dist\Secret-AF-Setup.exe" goto :fail
echo.
echo Xong: dist\Secret-AF-Setup.exe
pause
exit /b 0

:locked
echo Khong xoa duoc node_modules. Dong app, VS Code, cua so lenh khac roi chay lai.
pause
exit /b 1
:broken
echo File thu vien van bi thieu. Kiem tra antivirus, chep thu muc ra C:\SecretAF roi chay lai.
:fail
echo Build that bai, xem loi o tren.
pause
exit /b 1
