#!/bin/bash
# Désinstalle Diizzy Edit (moteur, Python privé, panneau Photoshop). Vos photos ne sont pas touchées.
curl -s -m 2 -X POST http://127.0.0.1:47821/quit >/dev/null 2>&1
pkill -f 'EclatRetouche/engine/server.py' >/dev/null 2>&1
AGENT="$HOME/Library/LaunchAgents/com.diizzy.edit.moteur.plist"
launchctl unload "$AGENT" >/dev/null 2>&1; rm -f "$AGENT"
rm -rf "$HOME/Library/Application Support/Adobe/CEP/extensions/com.eclat.retouche"
rm -rf "$HOME/Library/Application Support/EclatRetouche"
echo "Diizzy Edit est désinstallé. Redémarrez Photoshop."
read -r -p "Appuyez sur Entrée pour fermer" _
