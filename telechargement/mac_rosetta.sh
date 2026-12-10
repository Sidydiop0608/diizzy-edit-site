#!/bin/bash
# Diizzy Edit — Mac à puce Apple (M1, M2, M3, M4…)
# Sur ces Mac, Photoshop n'affiche les panneaux « hérités » (comme Diizzy Edit)
# que s'il tourne avec Rosetta. Ce script :
#   1. installe Rosetta si besoin (outil gratuit d'Apple),
#   2. crée l'icône « Photoshop pour Diizzy Edit » (Bureau + Applications)
#      qui ouvre Photoshop avec Rosetta, sans rien changer d'autre.
# Utilisé par l'installateur et par l'outil de réparation.

DZ_LAUNCHER_NAME="Photoshop pour Diizzy Edit"

dz_find_photoshop() {
  # Photoshop le plus récent installé (hors versions bêta)
  DZ_PSAPP="$(ls -d /Applications/Adobe\ Photoshop*/Adobe\ Photoshop*.app 2>/dev/null | grep -vi beta | sort | tail -n 1)"
  [ -n "$DZ_PSAPP" ] || return 1
  local exe
  exe="$(defaults read "$DZ_PSAPP/Contents/Info" CFBundleExecutable 2>/dev/null)"
  [ -n "$exe" ] || exe="$(basename "$DZ_PSAPP" .app)"
  DZ_PSBIN="$DZ_PSAPP/Contents/MacOS/$exe"
  return 0
}

dz_rosetta_ok() { arch -x86_64 /usr/bin/true >/dev/null 2>&1; }

dz_setup_rosetta() {
  if [ "$(uname -m)" != "arm64" ]; then
    echo "  Mac Intel : rien à faire, le panneau s'affiche directement."
    return 0
  fi
  if ! dz_find_photoshop; then
    echo "  Photoshop introuvable dans le dossier Applications : étape ignorée."
    echo "  (Installez Photoshop puis lancez « REPARER le panneau (Mac).command ».)"
    return 0
  fi
  echo "  Photoshop trouvé : $(basename "$DZ_PSAPP" .app)"
  if ! file "$DZ_PSBIN" 2>/dev/null | grep -q x86_64; then
    echo "  ATTENTION : cette version de Photoshop ne fonctionne pas avec Rosetta."
    echo "  Le panneau peut rester invisible : écrivez-nous sur WhatsApp (77 334 45 37)."
    return 0
  fi
  if ! dz_rosetta_ok; then
    echo "  Installation de Rosetta (outil gratuit d'Apple, 1 minute)…"
    /usr/sbin/softwareupdate --install-rosetta --agree-to-license >/dev/null 2>&1
    if ! dz_rosetta_ok; then
      echo "  Le Mac va demander VOTRE mot de passe (celui de la session) pour installer Rosetta."
      osascript -e 'do shell script "/usr/sbin/softwareupdate --install-rosetta --agree-to-license" with administrator privileges' >/dev/null 2>&1
    fi
  fi
  if dz_rosetta_ok; then echo "  Rosetta est prêt."; else
    echo "  Rosetta n'a pas pu être installé. Dans Terminal : softwareupdate --install-rosetta"
  fi
  dz_make_launcher
}

dz_make_launcher() {
  local root="$HOME/Library/Application Support/EclatRetouche"
  local sh="$root/ouvrir_photoshop_rosetta.sh"
  mkdir -p "$root"
  cat > "$sh" <<EOS
#!/bin/bash
# Ouvre Photoshop avec Rosetta (le panneau Diizzy Edit s'affiche alors).
PSAPP="$DZ_PSAPP"
PSBIN="$DZ_PSBIN"
if [ "\$(osascript -e 'application id "com.adobe.Photoshop" is running' 2>/dev/null)" = "true" ]; then
  open -a "\$PSAPP"
  exit 0
fi
open --arch x86_64 -a "\$PSAPP" >/dev/null 2>&1 || (nohup arch -x86_64 "\$PSBIN" >/dev/null 2>&1 &)
EOS
  chmod +x "$sh"
  local tmp="$root/$DZ_LAUNCHER_NAME.app"
  rm -rf "$tmp"
  osacompile -o "$tmp" -e "do shell script \"/bin/bash \" & quoted form of \"$sh\"" >/dev/null 2>&1 || {
    echo "  Icône non créée : ouvrez Photoshop avec Rosetta (clic droit > Lire les informations > Ouvrir avec Rosetta)."
    return 0
  }
  # icône de Photoshop sur le lanceur
  local icn
  icn="$(defaults read "$DZ_PSAPP/Contents/Info" CFBundleIconFile 2>/dev/null)"
  [ -n "$icn" ] && { case "$icn" in *.icns) ;; *) icn="$icn.icns";; esac; }
  [ -n "$icn" ] && [ -f "$DZ_PSAPP/Contents/Resources/$icn" ] && cp "$DZ_PSAPP/Contents/Resources/$icn" "$tmp/Contents/Resources/applet.icns" 2>/dev/null
  touch "$tmp"
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/$DZ_LAUNCHER_NAME.app" "$HOME/Desktop/$DZ_LAUNCHER_NAME.app"
  cp -R "$tmp" "$HOME/Applications/" 2>/dev/null
  cp -R "$tmp" "$HOME/Desktop/" 2>/dev/null
  xattr -dr com.apple.quarantine "$HOME/Applications/$DZ_LAUNCHER_NAME.app" "$HOME/Desktop/$DZ_LAUNCHER_NAME.app" >/dev/null 2>&1
  echo "  Icône « $DZ_LAUNCHER_NAME » créée sur le Bureau et dans Applications."
  DZ_LAUNCHER="$HOME/Desktop/$DZ_LAUNCHER_NAME.app"
}

# Ouvre Photoshop avec Rosetta (fin d'installation / réparation)
dz_open_photoshop() {
  if [ "$(uname -m)" = "arm64" ] && [ -n "$DZ_PSAPP" ] && dz_rosetta_ok; then
    bash "$HOME/Library/Application Support/EclatRetouche/ouvrir_photoshop_rosetta.sh"
  elif dz_find_photoshop; then
    open -a "$DZ_PSAPP"
  fi
}
