@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Aegis Vault
cd /d "%~dp0"

set "APP_URL=http://localhost:3000"
set "HEALTH_URL=http://127.0.0.1:3000/api/health"
set "COMPOSE_PROJECT=aegis-vault"
if not "%AEGIS_PROJECT_NAME%"=="" set "COMPOSE_PROJECT=%AEGIS_PROJECT_NAME%"
set "COMPOSE=docker compose -p %COMPOSE_PROJECT% -f docker-compose.yml -f docker-compose.local.yml"
set "SLEEP=%SystemRoot%\System32\PING.EXE"
set "NO_BROWSER=0"
set "EXIT_CODE=0"
if /i "%~1"=="--no-browser" set "NO_BROWSER=1"

echo ==========================================
echo   Aegis Vault 1.0.0
echo ==========================================
echo.

where docker >nul 2>&1
if errorlevel 1 goto no_docker

docker info >nul 2>&1
if not errorlevel 1 goto docker_ready

echo Docker is not running. Starting Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
  start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
  goto wait_docker
)
if exist "%LOCALAPPDATA%\Docker\Docker Desktop.exe" (
  start "" "%LOCALAPPDATA%\Docker\Docker Desktop.exe"
  goto wait_docker
)
goto no_docker

:wait_docker
set /a DOCKER_TRIES=0
:wait_docker_loop
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
set /a DOCKER_TRIES+=1
if %DOCKER_TRIES% GEQ 90 goto docker_timeout
"%SLEEP%" -n 3 127.0.0.1 >nul
goto wait_docker_loop

:docker_ready
echo Docker is ready.
echo.

if exist ".env" goto env_ready
echo Creating local environment file...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "scripts\create-local-env.ps1"
if errorlevel 1 goto env_failed
if not exist ".env" goto env_failed

:env_ready
echo Building and starting containers...
echo This can take several minutes on the first launch.
%COMPOSE% up -d --build postgres redis app
if errorlevel 1 goto compose_failed

echo.
echo Waiting for the application...
set /a HEALTH_TRIES=0
:wait_app_loop
curl -fsS --max-time 3 "%HEALTH_URL%" >nul 2>&1
if not errorlevel 1 goto app_ready
set /a HEALTH_TRIES+=1
if %HEALTH_TRIES% GEQ 90 goto app_timeout
"%SLEEP%" -n 3 127.0.0.1 >nul
goto wait_app_loop

:app_ready
echo.
echo Application is ready: %APP_URL%
echo.
echo Administrator:
%COMPOSE% exec -T app node /app/scripts/bootstrap-admin-prod.mjs admin
echo.
echo To stop the application:
echo   %COMPOSE% down
echo Data remains in Docker volumes.
echo.
if "%NO_BROWSER%"=="1" goto done
start "" "%APP_URL%"
pause
goto done

:no_docker
echo.
echo ERROR: Docker was not found or Docker Desktop could not start.
echo Install Docker Desktop, start it, and run this file again.
echo https://www.docker.com/products/docker-desktop/
goto failed

:docker_timeout
echo.
echo ERROR: Docker Desktop did not start in time.
echo Start Docker Desktop manually and run this file again.
goto failed

:env_failed
echo.
echo ERROR: Could not create the local .env file.
echo Run this file again from the release folder.
goto failed

:compose_failed
echo.
echo ERROR: Docker Compose failed.
echo Check the output above, then run:
echo   %COMPOSE% logs app --tail=100
goto failed

:app_timeout
echo.
echo ERROR: The application did not become ready.
echo Check the logs:
echo   %COMPOSE% logs app --tail=100
goto failed

:failed
set "EXIT_CODE=1"
if "%NO_BROWSER%"=="1" goto done
pause
goto done

:done
endlocal & exit /b %EXIT_CODE%
