#!/usr/bin/env bash
# #449 — Ubuntu fournit GNU timeout. Garder le groupe de processus pour
# interrompre aussi les sous-processus de npx. Le job ne rejoue aucun test.
set -euo pipefail

for tentative in 1 2; do
  debut=$SECONDS
  echo "Installation Playwright ($*) — tentative $tentative/2, limite de 150 s"
  if timeout --kill-after=10s 150s npx playwright install --with-deps "$@"; then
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
  message="Installation Playwright ($*) — échec $tentative/2 après $((SECONDS - debut)) s, $cause"
  if [[ $tentative == 2 ]]; then
    echo "::error::$message. Arrêt avant les tests."
    exit "$code"
  fi
  echo "::warning::$message. Nouvelle tentative dans 3 s."
  sleep 3
done
