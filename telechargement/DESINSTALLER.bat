@echo off
echo Desinstallation d Eclat Retouche IA...
call "%LOCALAPPDATA%\EclatRetouche\ARRETER_MOTEUR.bat"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Eclat Moteur.lnk" 2>nul
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); Remove-Item (Join-Path $d '*clat - *moteur.lnk') -ErrorAction SilentlyContinue"
rmdir /s /q "%LOCALAPPDATA%\EclatRetouche"
echo Termine. Pour retirer le panneau : Creative Cloud ^> Extensions, ou UXP Developer Tool.
pause
