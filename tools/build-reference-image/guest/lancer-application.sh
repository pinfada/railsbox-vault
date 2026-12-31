#!/bin/sh
# Le pont lance les migrations puis Puma avec les paramètres privés dans
# l'environnement du processus, sans les passer dans ses arguments.
set -eu
if sh /opt/vault/schema-du-volume.sh; then
  echo "[init] lancement de l'application"
  code=0
  sh /opt/vault/start-app.sh > /dev/null 2>&1 || code=$?
  echo "[vault] application arretee (code $code)"
  exit "$code"
fi
echo "[init] application NON lancee : le schema des donnees l'interdit"
exit 1
