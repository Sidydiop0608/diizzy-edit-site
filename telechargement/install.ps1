# Installateur Diizzy Edit (Windows 10/11) — Photoshop 2022 ou plus récent
# Installe : Python privé + moteur de retouche + modèles IA + plugin Photoshop.
# Rien n'est installé pour tout le système : tout va dans %LOCALAPPDATA%\EclatRetouche.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Join-Path $env:LOCALAPPDATA 'EclatRetouche'
$Py   = Join-Path $Root 'python'
$Eng  = Join-Path $Root 'engine'
$Log  = Join-Path $Here 'installation.log'
Start-Transcript -Path $Log -Force | Out-Null

function Step($n, $t) { Write-Host ""; Write-Host "[$n/7] $t" -ForegroundColor Yellow }
function Download($url, $dest) {
  for ($i = 1; $i -le 3; $i++) {
    try { Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing; return }
    catch { Write-Host "  nouvelle tentative ($i)..."; Start-Sleep -Seconds 3 }
  }
  throw "Téléchargement impossible : $url"
}

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "   Diizzy Edit - Installation" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

try {
  # 0. Arrêter un ancien moteur s'il tourne
  Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -like '*EclatRetouche*server.py*' } |
    ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }

  Step 1 "Préparation du dossier $Root"
  New-Item -ItemType Directory -Force -Path $Root | Out-Null
  if (Test-Path $Eng) {
    # on conserve les modèles déjà téléchargés
    Get-ChildItem $Eng -Exclude models | Remove-Item -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $Eng | Out-Null
  Copy-Item -Path (Join-Path $Here 'engine\*') -Destination $Eng -Recurse -Force

  Step 2 "Installation de Python (privé, ~25 Mo)"
  if (-not (Test-Path (Join-Path $Py 'python.exe'))) {
    $zip = Join-Path $env:TEMP 'eclat-python.zip'
    Download 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip' $zip
    Expand-Archive -Path $zip -DestinationPath $Py -Force
    Remove-Item $zip
    $pth = Join-Path $Py 'python311._pth'
    (Get-Content $pth) -replace '^#\s*import site', 'import site' | Set-Content $pth -Encoding ASCII
    $getpip = Join-Path $env:TEMP 'get-pip.py'
    Download 'https://bootstrap.pypa.io/get-pip.py' $getpip
    & (Join-Path $Py 'python.exe') $getpip --no-warn-script-location
    if ($LASTEXITCODE -ne 0) { throw "Installation de pip impossible." }
  } else { Write-Host "  déjà installé." }

  Step 3 "Installation des bibliothèques d'IA (~300 Mo, quelques minutes)"
  & (Join-Path $Py 'python.exe') -m pip install --upgrade --no-warn-script-location -r (Join-Path $Eng 'requirements.txt')
  if ($LASTEXITCODE -ne 0) { throw "Installation des bibliothèques impossible (voir installation.log)." }

  Step 4 "Téléchargement des modèles d'IA"
  $Models = Join-Path $Eng 'models'
  New-Item -ItemType Directory -Force -Path $Models | Out-Null
  $list = @{
    'selfie_multiclass_256x256.tflite' = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'
    'face_landmarker.task'             = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task'
  }
  foreach ($k in $list.Keys) {
    $dest = Join-Path $Models $k
    if (-not (Test-Path $dest) -or (Get-Item $dest).Length -lt 100000) { Write-Host "  $k"; Download $list[$k] $dest }
    else { Write-Host "  $k (déjà présent)" }
  }

  Step 5 "Démarrage automatique du moteur avec Windows"
  $pyw = Join-Path $Py 'pythonw.exe'
  $srv = Join-Path $Eng 'server.py'
  $shell = New-Object -ComObject WScript.Shell
  $startup = [Environment]::GetFolderPath('Startup')
  $desktop = [Environment]::GetFolderPath('Desktop')
  foreach ($lnkPath in @((Join-Path $startup 'Eclat Moteur.lnk'), (Join-Path $desktop 'Diizzy Edit - Démarrer le moteur.lnk'))) {
    $l = $shell.CreateShortcut($lnkPath)
    $l.TargetPath = $pyw; $l.Arguments = "`"$srv`""; $l.WorkingDirectory = $Eng
    $l.Description = 'Moteur de retouche Diizzy Edit (nécessaire au plugin Photoshop)'
    $l.Save()
  }
  Copy-Item (Join-Path $Here 'outils\*.bat') $Root -Force
  $l = $shell.CreateShortcut((Join-Path $desktop 'Diizzy Edit - Arrêter le moteur.lnk'))
  $l.TargetPath = Join-Path $Root 'ARRETER_MOTEUR.bat'; $l.Save()
  Start-Process -FilePath $pyw -ArgumentList "`"$srv`"" -WorkingDirectory $Eng -WindowStyle Hidden

  Step 6 "Vérification du moteur"
  $ok = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Seconds 2
    try { $r = Invoke-RestMethod -Uri 'http://127.0.0.1:47821/health' -TimeoutSec 3; $ok = $true; break } catch {}
  }
  if ($ok) {
    Write-Host "  Moteur prêt. Segmentation : $($r.modeles.segmentation) / Visage : $($r.modeles.visage)" -ForegroundColor Green
  } else {
    Write-Host "  Le moteur ne répond pas encore. Voir $Eng\moteur.log" -ForegroundColor Red
  }

  Step 7 "Installation du panneau dans Photoshop"
  # Panneau au format « extension » (fonctionne même sans Creative Cloud) :
  # aucun droit administrateur nécessaire.
  $cepSrc = Join-Path $Here 'cep'
  $cepLocal = Join-Path $Root 'cep'
  if (Test-Path $cepLocal) { Remove-Item $cepLocal -Recurse -Force }
  Copy-Item $cepSrc $cepLocal -Recurse -Force
  $cepDest = Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.eclat.retouche'
  if (Test-Path $cepDest) { Remove-Item $cepDest -Recurse -Force }
  New-Item -ItemType Directory -Force -Path (Split-Path $cepDest) | Out-Null
  Copy-Item $cepSrc $cepDest -Recurse -Force
  foreach ($v in 9..14) {
    New-Item -Path "HKCU:\Software\Adobe\CSXS.$v" -Force | Out-Null
    Set-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.$v" -Name 'PlayerDebugMode' -Value '1'
  }
  Copy-Item (Join-Path $Here 'METTRE_A_JOUR_PANNEAU.jsx') $Root -Force
  Write-Host "  Panneau installé. Redémarrez Photoshop : menu Fenêtre > Extensions (héritées) > Diizzy Edit." -ForegroundColor Green

  Write-Host ""
  Write-Host "INSTALLATION TERMINÉE" -ForegroundColor Green
} catch {
  Write-Host ""
  Write-Host "ERREUR : $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Envoyez le fichier installation.log pour obtenir de l'aide." -ForegroundColor Red
} finally {
  Stop-Transcript | Out-Null
  Write-Host ""
  Read-Host "Appuyez sur Entrée pour fermer"
}
