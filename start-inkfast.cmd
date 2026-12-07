@echo off
rem Double-click this file to start Inkfast and open it in your browser.
title Inkfast
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Inkfast needs Node.js, and it isn't installed on this computer.
  echo Get it from https://nodejs.org, then double-click this file again.
  echo.
  pause
  exit /b 1
)

node scripts\start.mjs --open
if errorlevel 1 (
  echo Inkfast stopped. The message above says why.
  echo.
  pause
)
