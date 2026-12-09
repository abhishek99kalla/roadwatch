@echo off
setlocal
cd /d "%~dp0"

set "NODE22=%LOCALAPPDATA%\Programs\RoadWatchNode22\node-v22.23.5-win-x64"
if not exist "%NODE22%\npm.cmd" (
  echo Node.js 22 was not found at:
  echo %NODE22%
  echo Install or restore the portable Node.js 22 runtime, then try again.
  pause
  exit /b 1
)

if not exist "node_modules\express" (
  echo RoadWatch dependencies are missing. Run npm ci from this folder first.
  pause
  exit /b 1
)

set "PATH=%NODE22%;%PATH%"
echo Starting RoadWatch. Open http://localhost:3000 in any browser on this computer.
echo Do not use VS Code Live Server or a file:// URL.
call "%NODE22%\npm.cmd" start
pause
