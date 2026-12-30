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
voisin_en_cours=""
temp_en_cours=""
copie_en_cours=""

delai_tentative=150
if [[ -n ${PLAYWRIGHT_DELAI_TENTATIVE_S:-} ]]; then
  if [[ ${PLAYWRIGHT_DELAI_TENTATIVE_S} =~ ^[0-9]+$ ]] &&
    ((PLAYWRIGHT_DELAI_TENTATIVE_S >= 1 && PLAYWRIGHT_DELAI_TENTATIVE_S <= 150)); then
    delai_tentative=$PLAYWRIGHT_DELAI_TENTATIVE_S
  else
    echo "::error::PLAYWRIGHT_DELAI_TENTATIVE_S doit être un entier entre 1 et 150." >&2
    exit 2
  fi
fi

remplacer_fichier_miroirs() {
  local source=$1
  local sauvegarde_a_activer=${2:-}
  local voisin="${fichier_miroirs}.playwright.$$"
  voisin_en_cours=$voisin
  if ! sudo -n cp -- "$source" "$voisin"; then
    sudo -n rm -f -- "$voisin" >/dev/null 2>&1 || true
    voisin_en_cours=""
    return 1
  fi
  if [[ -e $fichier_miroirs ]]; then
    if ! sudo -n chmod --reference="$fichier_miroirs" -- "$voisin"; then
      sudo -n rm -f -- "$voisin" >/dev/null 2>&1 || true
      voisin_en_cours=""
      return 1
    fi
  elif ! sudo -n chmod 644 -- "$voisin"; then
    sudo -n rm -f -- "$voisin" >/dev/null 2>&1 || true
    voisin_en_cours=""
    return 1
  fi
  if ! sudo -n cmp -s -- "$source" "$voisin"; then
    sudo -n rm -f -- "$voisin" >/dev/null 2>&1 || true
    voisin_en_cours=""
    return 1
  fi
  if [[ -n $sauvegarde_a_activer ]]; then
    sauvegarde_miroirs=$sauvegarde_a_activer
    copie_en_cours=""
  fi
  if ! sudo -n mv -f -- "$voisin" "$fichier_miroirs"; then
    if [[ -n $sauvegarde_a_activer ]]; then
      sauvegarde_miroirs=""
      copie_en_cours=$sauvegarde_a_activer
    fi
    sudo -n rm -f -- "$voisin" >/dev/null 2>&1 || true
    voisin_en_cours=""
    return 1
  fi
  voisin_en_cours=""
  return 0
}

restaurer_miroirs() {
  if [[ -n $temp_en_cours ]]; then
    rm -f -- "$temp_en_cours" >/dev/null 2>&1 || true
    temp_en_cours=""
  fi
  if [[ -n $copie_en_cours ]]; then
    rm -f -- "$copie_en_cours" >/dev/null 2>&1 || true
    copie_en_cours=""
  fi
  if [[ -n $voisin_en_cours ]]; then
    sudo -n rm -f -- "$voisin_en_cours" >/dev/null 2>&1 || true
    voisin_en_cours=""
  fi
  if [[ -n $sauvegarde_miroirs && -s $sauvegarde_miroirs ]]; then
    if remplacer_fichier_miroirs "$sauvegarde_miroirs"; then
      rm -f -- "$sauvegarde_miroirs"
      sauvegarde_miroirs=""
    else
      echo "::warning::Installation Playwright — échec de la restauration de $fichier_miroirs ; sauvegarde conservée dans $sauvegarde_miroirs."
    fi
  fi
}

interrompre() {
  local signal=$1
  restaurer_miroirs
  trap - "$signal" EXIT
  kill -s "$signal" "$$"
}

trap restaurer_miroirs EXIT
trap 'interrompre INT' INT
trap 'interrompre TERM' TERM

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

  local copie=""
  copie=$(mktemp) || {
    echo "::warning::Installation Playwright — impossible de sauvegarder $fichier_miroirs ; nouvel essai sans changement de miroir."
    return 0
  }
  copie_en_cours=$copie
  if ! cp -- "$fichier_miroirs" "$copie" || [[ ! -s $copie ]] || ! cmp -s -- "$fichier_miroirs" "$copie"; then
    rm -f -- "$copie"
    copie_en_cours=""
    echo "::warning::Installation Playwright — impossible de sauvegarder $fichier_miroirs ; nouvel essai sans changement de miroir."
    return 0
  fi

  local nouveau=""
  nouveau=$(mktemp) || {
    rm -f -- "$copie"
    copie_en_cours=""
    echo "::warning::Installation Playwright — impossible de basculer $fichier_miroirs ; nouvel essai sans changement de miroir."
    return 0
  }
  temp_en_cours=$nouveau
  printf '%s\n' "${secours[@]}" >"$nouveau"

  if remplacer_fichier_miroirs "$nouveau" "$copie"; then
    echo "Installation Playwright — bascule vers le miroir officiel suivant : $suivant_url (retrait de $premier_url)"
  else
    rm -f -- "$copie"
    copie_en_cours=""
    echo "::warning::Installation Playwright — impossible de basculer $fichier_miroirs ; nouvel essai sans changement de miroir."
  fi
  rm -f -- "$nouveau"
  temp_en_cours=""
}

installer() {
  if [[ $dependances == non ]]; then
    phase="paquets Ubuntu"
    # Le délai doit couvrir aussi les descendants privilégiés d'APT.
    # Playwright lancé en root n'appelle pas un second sudo.
    sudo -n /usr/bin/timeout --kill-after=10s "${delai_tentative}s" "$node" "$cli" install-deps "$@" || return $?
    dependances=oui
  fi

  # Installer les moteurs sous le compte qui exécutera les tests, dans son cache.
  phase="navigateurs"
  local reste=$((delai_tentative - (SECONDS - debut)))
  if ((reste <= 0)); then return 124; fi
  timeout --kill-after=10s "${reste}s" "$node" "$cli" install "$@"
}

for tentative in 1 2; do
  debut=$SECONDS
  echo "Installation Playwright ($*) — tentative $tentative/2, limite de ${delai_tentative} s"
  if installer "$@"; then
    echo "Installation Playwright terminée en $((SECONDS - debut)) s"
    exit 0
  else
    code=$?
  fi

  cause="code $code"
  case "$code" in
    124) cause="limite de ${delai_tentative} s dépassée (code 124)" ;;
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
