#!/bin/sh
# Lanceur de l'application de référence. Appelé par l'init, jamais directement.
set -eu

if [ "${VAULT_RELEVE_FUSEAUX:-0}" = 1 ]; then
  read -r instant _reste < /proc/uptime &&
    printf '%s\n' "$instant" > /run/vault-releve-shell || true
fi

. /opt/vault/env.sh

cd /app
# Puma exige tmp/pids ; ActiveStorage et SQLite exigent leurs répertoires. Ils
# sont créés par la construction du disque, mais un disque reconstruit à la main
# ne doit pas échouer pour un répertoire manquant.
mkdir -p tmp/pids log var/db var/storage

echo "$$" > /run/vault-puma.pid
# Seule l'épreuve de démarrage pose cette option de noyau. Le coffre n'arme aucun relevé.
if [ "${VAULT_RELEVE_FUSEAUX:-0}" = 1 ]; then
  export RUBYOPT="-r/opt/vault/releve-fuseaux.rb $RUBYOPT"
  read -r instant _reste < /proc/uptime &&
    printf '%s\n' "$instant" >> /run/vault-releve-shell || true
fi
exec bundle exec puma config.ru -b "tcp://127.0.0.1:${PORT}"
