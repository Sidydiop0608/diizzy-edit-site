#!/bin/bash
# Double-cliquez ce fichier pour installer Diizzy Edit sur Mac.
cd "$(dirname "$0")"
xattr -dr com.apple.quarantine . >/dev/null 2>&1
bash ./install_mac.sh
