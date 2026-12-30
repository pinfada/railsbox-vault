#!/usr/bin/env bash
# #449 — Exécutants Ubuntu éphémères. Deux tentatives de 150 s au total
# chacune, puis 10 s de grâce avant KILL. Le job ne rejoue aucun test.
set -euo pipefail

node=$(command -v node)
cli=node_modules/playwright/cli.js
dependances=non

installer() {
  if [[ $dependances == non ]]; then
    phase="paquets Ubuntu"
    # Le délai doit couvrir aussi les descendants privilégiés d'APT.
    # Playwright lancé en root n'appelle pas un second sudo.
    sudo -n /usr/bin/timeout --kill-after=10s 150s "$node" "$cli" install-deps "$@" || return $?
    dependances=oui
  fi

  # Installer les moteurs sous le compte qui exécutera les tests, dans son cache.
  phase="navigateurs"
  local reste=$((150 - (SECONDS - debut)))
  if ((reste <= 0)); then return 124; fi
  timeout --kill-after=10s "${reste}s" "$node" "$cli" install "$@"
}

for tentative in 1 2; do
  debut=$SECONDS
  echo "Installation Playwright ($*) — tentative $tentative/2, limite de 150 s"
  if installer "$@"; then
    echo "Installation Playwright terminée en $((SECONDS - debut)) s"
    exit 0
  else
    code=$?
  fi

  cause="code $code"
  case "$code" in
    124) cause="limite de 150 s dépassée (code 124)" ;;
    137) cause="processus tué (code 137)" ;;
  esac
  message="Installation Playwright ($*) — $phase, échec $tentative/2 après $((SECONDS - debut)) s, $cause"
  if [[ $tentative == 2 ]]; then
    echo "::error::$message. Arrêt avant les tests."
    exit "$code"
  fi
  echo "::warning::$message. Une nouvelle tentative suivra."
  sleep 3
  if [[ $dependances == non ]]; then
    # Une interruption peut survenir pendant la configuration des paquets.
    sudo -n /usr/bin/timeout --kill-after=5s 15s env DEBIAN_FRONTEND=noninteractive dpkg --configure -a ||
      echo "::warning::Installation Playwright — reprise de dpkg incomplète avant le second essai."
  fi
done
