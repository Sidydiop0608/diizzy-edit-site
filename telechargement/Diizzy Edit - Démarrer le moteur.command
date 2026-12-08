#!/bin/bash
R="$HOME/Library/Application Support/EclatRetouche"
cd "$R/engine" && nohup "$R/python/bin/python3" "$R/engine/server.py" >/dev/null 2>&1 &
echo "Moteur Diizzy Edit démarré."; sleep 2
