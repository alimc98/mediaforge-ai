@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul

REM ============================================================
REM  MediaForge AI fix installer - multi-reference images + paste UX
REM  Copies the 8 fix files into the project next to this folder.
REM  Creates a .bak-<timestamp> backup of every file it overwrites.
REM ============================================================

set "PKG=%~dp0"
set "DEST=%PKG%.."

if not exist "%DEST%\package.json" (
  echo [ERROR] package.json not found in "%DEST%".
  echo         Place the fix-multi-reference-images folder NEXT TO the
  echo         MediaForge project folder ^(beside its package.json^) and rerun.
  exit /b 1
)
if not exist "%DEST%\src\app\create\page.tsx" (
  echo [ERROR] This does not look like a MediaForge AI checkout: %DEST%
  exit /b 1
)

for /f "tokens=1-4 delims=/.- " %%a in ("%date%") do set "STAMP=%%d%%b%%c"
for /f "tokens=1-2 delims=:." %%a in ("%time: =0%") do set "STAMP=!STAMP!-%%a%%b"
set "STAMP=%STAMP::=%"

set "FILES=src\components\create\image-upload.tsx src\app\create\page.tsx src\lib\paste-target.ts src\lib\i18n\dictionaries.ts tests\validation.test.ts tests\paste-isolation.test.tsx tests\paste-target.test.tsx vitest.config.ts"

for %%F in (%FILES%) do (
  if not exist "%PKG%%%F" (
    echo [ERROR] Missing file in package: %%F
    exit /b 1
  )
  if exist "%DEST%\%%F" (
    copy /y "%DEST%\%%F" "%DEST%\%%F.bak-%STAMP%" >nul
    echo   backed up: %%F.bak-%STAMP%
  )
  for %%D in ("%%F") do set "DIR=%%~dpD"
  if not exist "%DEST%\!DIR!" mkdir "%DEST%\!DIR!" 2>nul
  copy /y "%PKG%%%F" "%DEST%\%%F" >nul
  echo   installed: %%F
)

echo.
echo [OK] Fix applied. Backups: *.bak-%STAMP%
echo Next steps:  npx tsc --noEmit   ^&^&   npm test
endlocal
