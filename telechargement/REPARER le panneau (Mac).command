#!/bin/bash
# Diizzy Edit : répare l'affichage du panneau dans Photoshop (Mac).
# À lancer si « Fenêtre > Extensions (héritées) > Diizzy Edit » n'apparaît pas.
cd "$(dirname "$0")"
HERE="$(pwd)"
ROOT="$HOME/Library/Application Support/EclatRetouche"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.eclat.retouche"
echo "=============================================="
echo "   Diizzy Edit - Réparation du panneau (Mac)"
echo "=============================================="
ps_ouvert() { [ "$(osascript -e 'application id "com.adobe.Photoshop" is running' 2>/dev/null)" = "true" ]; }
if ps_ouvert; then
  echo ""
  echo ">>> QUITTEZ Photoshop (Cmd+Q). La réparation continue dès qu'il est fermé..."
  while ps_ouvert; do sleep 2; done
fi
# 1. retrouver le panneau : dossier d'installation, ou copie déjà installée
SRC=""
[ -f "$HERE/cep/CSXS/manifest.xml" ] && SRC="$HERE/cep"
[ -z "$SRC" ] && [ -f "$ROOT/cep/CSXS/manifest.xml" ] && SRC="$ROOT/cep"
if [ -n "$SRC" ]; then
  rm -rf "$DEST"; mkdir -p "$(dirname "$DEST")"; cp -R "$SRC" "$DEST"
  echo "[1/4] Panneau recopié dans Photoshop."
elif [ -f "$DEST/CSXS/manifest.xml" ]; then
  echo "[1/4] Panneau déjà en place."
else
  echo "[1/4] ERREUR : panneau introuvable. Relancez l'installation complète (INSTALLER)."
  read -r -p "Appuyez sur Entrée pour fermer" _; exit 1
fi
# 2. lever le blocage des fichiers téléchargés
xattr -dr com.apple.quarantine "$DEST" "$ROOT" >/dev/null 2>&1
echo "[2/4] Blocage de sécurité des fichiers téléchargés levé."
# 3. autoriser les panneaux non signés (Photoshop 2022 à 2026 et suivants)
for v in 9 10 11 12 13 14 15 16; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done
killall cfprefsd >/dev/null 2>&1
echo "[3/4] Photoshop autorisé à charger le panneau."
# 4. Mac à puce Apple : Rosetta + icône « Photoshop pour Diizzy Edit »
MR=""
[ -f "$HERE/mac_rosetta.sh" ] && MR="$HERE/mac_rosetta.sh"
[ -z "$MR" ] && [ -f "$ROOT/mac_rosetta.sh" ] && MR="$ROOT/mac_rosetta.sh"
if [ -n "$MR" ]; then
  # shellcheck source=/dev/null
  . "$MR"
  echo "[4/4] Mac à puce Apple : Rosetta et icône de lancement"
  dz_setup_rosetta
fi
echo ""
echo "C'EST RÉPARÉ."
if [ "$(uname -m)" = "arm64" ]; then
  echo "Ouvrez TOUJOURS Photoshop avec l'icône « Photoshop pour Diizzy Edit » (Bureau)."
fi
echo "Puis : Fenêtre > Extensions (héritées) > Diizzy Edit."
echo "Menu grisé ? Photoshop > Réglages > Plug-ins : cochez « Charger les panneaux d'extension »,"
echo "puis quittez et rouvrez Photoshop avec l'icône."
echo ""
if declare -f dz_open_photoshop >/dev/null; then echo "Ouverture de Photoshop…"; dz_open_photoshop; fi
read -r -p "Appuyez sur Entrée pour fermer" _
