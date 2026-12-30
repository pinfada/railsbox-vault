#!/usr/bin/env bash
# #449 / #478 — Exécutants Ubuntu éphémères. Deux tentatives de 150 s au total
# chacune, puis 10 s de grâce avant KILL. Le job ne rejoue aucun test.
# Après un échec sur les paquets Ubuntu, le second essai retire le premier
# miroir de /etc/apt/apt-mirrors.txt pour passer au miroir officiel suivant.
set -euo pipefail

node=$(command -v node)
cli=node_modules/playwright/cli.js
dependances=non
fichier_miroirs=${PLAYWRIGHT_FICHIER_MIROIRS_APT:-/etc/apt/apt-mirrors.txt}
sauvegarde_miroirs=""

restaurer_miroirs() {
  if [[ -n $sauvegarde_miroirs && -f $sauvegarde_miroirs ]]; then
    sudo -n tee "$fichier_miroirs" >/dev/null <"$sauvegarde_miroirs" || true
    rm -f "$sauvegarde_miroirs"
    sauvegarde_miroirs=""
  fi
}
trap restaurer_miroirs EXIT

basculer_miroir_ubuntu() {
  [[ -r $fichier_miroirs ]] || return 0
  local motif_officiel='^https?://([a-z0-9-]+\.)+ubuntu\.com/ubuntu/?$'
  local premier_url=""
  local suivant_url=""
  local -a secours=()
  local ligne url
  while IFS= read -r ligne || [[ -n $ligne ]]; do
    ligne=${ligne%$'\r'}
    [[ -z ${ligne//[[:space:]]/} || $ligne =~ ^[[:space:]]*# ]] && continue
    read -r url _ <<<"$ligne"
    if [[ -z $premier_url ]]; then
      premier_url=$url
      continue
    fi
    if [[ $url =~ $motif_officiel && ${url%/} != "${premier_url%/}" ]]; then
      secours+=("$ligne")
      if [[ -z $suivant_url ]]; then
        suivant_url=$url
      fi
    fi
  done <"$fichier_miroirs"

  if ((${#secours[@]} == 0)); then
    echo "Installation Playwright — aucun autre miroir officiel Ubuntu dans $fichier_miroirs."
    return 0
  fi

  local nouveau
  sauvegarde_miroirs=$(mktemp)
  cp "$fichier_miroirs" "$sauvegarde_miroirs"
  nouveau=$(mktemp)
  printf '%s\n' "${secours[@]}" >"$nouveau"
  if sudo -n tee "$fichier_miroirs" >/dev/null <"$nouveau"; then
    echo "Installation Playwright — bascule vers le miroir officiel suivant : $suivant_url (retrait de $premier_url)"
  else
    rm -f "$sauvegarde_miroirs"
    sauvegarde_miroirs=""
    echo "::warning::Installation Playwright — impossible de basculer $fichier_miroirs ; nouvel essai sans changement de miroir."
  fi
  rm -f "$nouveau"
}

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
    basculer_miroir_ubuntu
  fi
done
