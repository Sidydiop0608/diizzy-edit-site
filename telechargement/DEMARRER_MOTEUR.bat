@echo off
start "" "%LOCALAPPDATA%\EclatRetouche\python\pythonw.exe" "%LOCALAPPDATA%\EclatRetouche\engine\server.py"
echo Moteur Eclat demarre.
timeout /t 3 >nul
