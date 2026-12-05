@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\index.html" (
    call npm.cmd run build
    if errorlevel 1 goto failed
)
echo Catalogo: http://127.0.0.1:4180/
echo Panel de productos: http://127.0.0.1:4180/admin/
node server/preview.mjs
if errorlevel 1 goto failed
exit /b 0

:failed
echo Si la vista previa ya esta en marcha, abre http://127.0.0.1:4180/admin/
pause
exit /b 1
