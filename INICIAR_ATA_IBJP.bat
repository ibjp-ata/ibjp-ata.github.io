@echo off
title Assembleias e Atas IBJP - Simulador Local
cd /d "%~dp0"
echo ====================================================================
echo   SISTEMA DE ASSEMBLEIAS E ATAS - IBJP (Simulador Local)
echo   App do Membro : http://127.0.0.1:3040/
echo   Painel Admin  : http://127.0.0.1:3040/admin/
echo   Telao 16:9    : http://127.0.0.1:3040/telao/
echo ====================================================================
echo.
start "" "http://127.0.0.1:3040/"
node server\simulador.js
pause
