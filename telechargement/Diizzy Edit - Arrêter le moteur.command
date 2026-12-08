#!/bin/bash
curl -s -m 2 -X POST http://127.0.0.1:47821/quit >/dev/null 2>&1
pkill -f 'EclatRetouche/engine/server.py' >/dev/null 2>&1
echo "Moteur Diizzy Edit arrêté."; sleep 2
