#!/bin/bash
# Installateur Diizzy Edit (macOS 11 ou plus récent, Mac Apple Silicon ou Intel)
# Installe : Python privé + moteur de retouche + modèles IA + panneau Photoshop.
# Rien n'est installé pour tout le système : tout va dans
# ~/Library/Application Support/EclatRetouche (aucun mot de passe administrateur).

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HOME/Library/Application Support/EclatRetouche"
PY="$ROOT/python"
ENG="$ROOT/engine"
LOG="$HERE/installation.log"
exec > >(tee "$LOG") 2>&1

step() { echo ""; echo "[$1/8] $2"; }
fail() { echo ""; echo "ERREUR : $1"; echo "Envoyez le fichier installation.log pour obtenir de l'aide."; echo ""; read -r -p "Appuyez sur Entrée pour fermer" _; exit 1; }
download() {
  for i in 1 2 3; do
    curl -fL --retry 2 -o "$2" "$1" && return 0
    echo "  nouvelle tentative ($i)..."; sleep 3
  done
  fail "Téléchargement impossible : $1"
}

echo "=============================================="
echo "   Diizzy Edit - Installation (Mac)"
echo "=============================================="

# 0. arrêter un ancien moteur
curl -s -m 2 -X POST http://127.0.0.1:47821/quit >/dev/null 2>&1
pkill -f 'EclatRetouche/engine/server.py' >/dev/null 2>&1

# Photoshop doit être fermé pendant l'installation (sinon il ne voit pas le panneau)
ps_ouvert() { [ "$(osascript -e 'application id "com.adobe.Photoshop" is running' 2>/dev/null)" = "true" ]; }
if ps_ouvert; then
  echo ""
  echo ">>> Photoshop est ouvert. Enregistrez votre travail, puis QUITTEZ Photoshop (Cmd+Q)."
  echo "    L'installation continue toute seule dès que Photoshop est fermé..."
  while ps_ouvert; do sleep 2; done
  echo "    Photoshop est fermé, on continue."
fi

step 1 "Installation du panneau dans Photoshop"
mkdir -p "$ROOT" || fail "Impossible de créer $ROOT"
rm -rf "$ROOT/cep"; cp -R "$HERE/cep" "$ROOT/cep"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.eclat.retouche"
rm -rf "$DEST"; mkdir -p "$(dirname "$DEST")"; cp -R "$HERE/cep" "$DEST" || fail "Copie du panneau impossible."
xattr -dr com.apple.quarantine "$DEST" "$ROOT/cep" >/dev/null 2>&1
# panneau non signé autorisé (Photoshop 2022 à 2026 et suivants)
for v in 9 10 11 12 13 14 15 16; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
killall cfprefsd >/dev/null 2>&1
[ -f "$DEST/CSXS/manifest.xml" ] || fail "Le panneau n'a pas été copié dans $DEST"
cp "$HERE/METTRE_A_JOUR_PANNEAU.jsx" "$ROOT/" 2>/dev/null
for f in "$HERE"/outils/*.command "$HERE"/*REPARER*.command; do [ -f "$f" ] && cp "$f" "$ROOT/" && chmod +x "$ROOT/$(basename "$f")"; done
echo "  Panneau installé."

step 2 "Mac à puce Apple (M1 à M4) : Photoshop prêt à afficher le panneau"
cp "$HERE/mac_rosetta.sh" "$ROOT/" 2>/dev/null
if [ -f "$HERE/mac_rosetta.sh" ]; then
  # shellcheck source=/dev/null
  . "$HERE/mac_rosetta.sh"
  dz_setup_rosetta
else
  echo "  (module Rosetta absent : étape ignorée)"
fi

step 3 "Préparation du moteur de retouche"
if [ -d "$ENG" ]; then
  # on conserve les modèles déjà téléchargés
  find "$ENG" -mindepth 1 -maxdepth 1 ! -name models -exec rm -rf {} +
fi
mkdir -p "$ENG"
cp -R "$HERE/engine/." "$ENG/" || fail "Copie du moteur impossible."

step 4 "Installation de Python (privé, ~25 Mo)"
if [ ! -x "$PY/bin/python3" ]; then
  ARCH="$(uname -m)"
  if [ "$ARCH" = "arm64" ]; then TRIPLE="aarch64-apple-darwin"; else TRIPLE="x86_64-apple-darwin"; fi
  # dernière version de Python 3.11 autonome (python-build-standalone)
  URL="$(curl -fsL https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest \
        | grep -o "https://[^\"]*cpython-3\.11\.[0-9]*+[0-9]*-$TRIPLE-install_only\.tar\.gz" | head -n 1)"
  if [ -z "$URL" ]; then
    URL="https://github.com/indygreg/python-build-standalone/releases/download/20240224/cpython-3.11.8%2B20240224-$TRIPLE-install_only.tar.gz"
  fi
  TGZ="$(mktemp -t diizzy-python).tar.gz"
  download "$URL" "$TGZ"
  rm -rf "$PY"
  tar -xzf "$TGZ" -C "$ROOT" || fail "Décompression de Python impossible."
  rm -f "$TGZ"
  [ -x "$PY/bin/python3" ] || fail "Python n'a pas été installé correctement."
else
  echo "  déjà installé."
fi
xattr -dr com.apple.quarantine "$PY" >/dev/null 2>&1

step 5 "Installation des bibliothèques d'IA (~300 Mo, quelques minutes)"
"$PY/bin/python3" -m pip install --upgrade --no-warn-script-location pip >/dev/null
"$PY/bin/python3" -m pip install --upgrade --no-warn-script-location -r "$ENG/requirements.txt" \
  || fail "Installation des bibliothèques impossible (voir installation.log)."

step 6 "Téléchargement des modèles d'IA"
MOD="$ENG/models"; mkdir -p "$MOD"
get_model() {
  if [ ! -f "$MOD/$1" ] || [ "$(stat -f%z "$MOD/$1")" -lt 100000 ]; then echo "  $1"; download "$2" "$MOD/$1"; else echo "  $1 (déjà présent)"; fi
}
get_model selfie_multiclass_256x256.tflite https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite
get_model face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task

step 7 "Démarrage automatique du moteur avec le Mac"
AGENT="$HOME/Library/LaunchAgents/com.diizzy.edit.moteur.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.diizzy.edit.moteur</string>
  <key>ProgramArguments</key><array><string>$PY/bin/python3</string><string>$ENG/server.py</string></array>
  <key>WorkingDirectory</key><string>$ENG</string>
  <key>RunAtLoad</key><true/>
</dict></plist>
PLIST
launchctl unload "$AGENT" >/dev/null 2>&1
launchctl load "$AGENT" >/dev/null 2>&1 || (cd "$ENG" && nohup "$PY/bin/python3" "$ENG/server.py" >/dev/null 2>&1 &)
for f in "$HERE"/outils/*.command; do [ -f "$f" ] && cp "$f" "$ROOT/" && chmod +x "$ROOT/$(basename "$f")"; done

step 8 "Vérification du moteur"
OK=0
for i in $(seq 1 40); do
  sleep 2
  if curl -s -m 3 http://127.0.0.1:47821/health >/dev/null; then OK=1; break; fi
done
if [ $OK = 1 ]; then echo "  Moteur prêt."; else echo "  Le moteur ne répond pas encore. Voir $ENG/moteur.log"; fi

echo ""
echo "=============================================="
echo "   INSTALLATION TERMINÉE"
echo "=============================================="
echo ""
if [ "$(uname -m)" = "arm64" ] && [ -n "$DZ_LAUNCHER" ]; then
  echo "IMPORTANT (Mac M1 à M4) : ouvrez TOUJOURS Photoshop avec l'icône"
  echo "« Photoshop pour Diizzy Edit » (sur le Bureau). Sinon le panneau reste caché."
  echo ""
fi
echo "Photoshop s'ouvre maintenant. Ensuite :"
echo "  menu Fenêtre > Extensions (héritées) > Diizzy Edit"
echo "  puis collez votre code d'activation."
echo ""
echo "Le menu « Extensions (héritées) » est grisé ? Photoshop > Réglages > Plug-ins :"
echo "cochez « Charger les panneaux d'extension », puis quittez et rouvrez Photoshop"
echo "avec l'icône « Photoshop pour Diizzy Edit »."
echo ""
if declare -f dz_open_photoshop >/dev/null; then dz_open_photoshop; fi

read -r -p "Appuyez sur Entrée pour fermer" _
