@echo off
setlocal
cd /d "%~dp0"
if not exist "dist\index.html" (
    call npm.cmd run build
    if errorlevel 1 goto failed
)
python -c "from functools import partial; from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler; import webbrowser; server=ThreadingHTTPServer(('127.0.0.1',4173),partial(SimpleHTTPRequestHandler,directory='dist')); webbrowser.open('http://127.0.0.1:4173/'); print('Vista previa local en http://127.0.0.1:4173/'); server.serve_forever()"
if errorlevel 1 goto failed
exit /b 0

:failed
echo Abre http://127.0.0.1:4173/ si la vista previa ya esta en marcha.
pause
exit /b 1
