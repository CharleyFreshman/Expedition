@echo off
cd /d "%~dp0"

echo ===== Sync all =====
node make\make_eden.js
if %errorlevel% neq 0 goto fail
node make\make_night.js
if %errorlevel% neq 0 goto fail
node make\make_abyss.js
if %errorlevel% neq 0 goto fail
node make\make_menu.js
if %errorlevel% neq 0 goto fail

echo.
echo ===== Upload Expedition to GitHub =====
node "d:\TraeCN\Garth\upload-to-github.js" expedition
if %errorlevel% neq 0 goto fail

echo.
echo Upload has completed.
goto end

:fail
echo.
echo Failed. Error code: %errorlevel%

:end
echo.
pause
