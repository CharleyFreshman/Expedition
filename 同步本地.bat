@echo off
cd /d "%~dp0"

echo ===== Sync all =====
node make\make_menu.js
if %errorlevel% neq 0 goto fail
node make\make_dev.js
if %errorlevel% neq 0 goto fail
node make\make_night.js
if %errorlevel% neq 0 goto fail
node make\make_abyss.js
if %errorlevel% neq 0 goto fail
node make\make_eden.js
if %errorlevel% neq 0 goto fail

echo.
echo Sync has completed.
goto end

:fail
echo.
echo Sync failed. Error code: %errorlevel%

:end
echo.
pause
