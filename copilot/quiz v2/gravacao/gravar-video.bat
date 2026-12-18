@echo off
chcp 65001 >nul
rem Duplo clique: gera as perguntas, substitui perguntas.json e grava o video na pasta Videos do Windows.
rem Exemplos:
rem   gravar-video.bat --aleatorio
rem   gravar-video.bat --tema "Astronomia" --quantidade 3 --tempo 20
rem   gravar-video.bat --manter
cd /d "%~dp0"
if not exist node_modules (
    call npm install || goto :erro
)
node gerar-e-gravar.js %*
if errorlevel 1 goto :erro
pause
exit /b 0
:erro
echo Falha ao gerar o video.
pause
exit /b 1
