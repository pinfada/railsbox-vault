#!/bin/sh
# Script `local-top` d'initramfs-tools : attend que le périphérique racine (/dev/sda1) existe
# jusqu'à 120 s (au lieu des 30 s par défaut de `scripts/local`), SANS dormir quand il est déjà là.
#
# Sous v86, l'horloge du guest suit l'horloge murale de l'hôte (#165) : sur un exécutant chargé,
# l'énumération IDE peut dépasser les 30 s de `slumber` avant de créer `/dev/sda1`, faisant tomber
# le boot dans `(initramfs)`. `rootdelay=120` dormait 120 s sans condition à chaque boot (`fbaaeb70`).
# Cette boucle rend immédiatement la main dès que `[ -b "$ROOT" ]` est vrai.

PREREQ=""

prereqs() {
  echo "$PREREQ"
}

case "${1:-}" in
  prereqs)
    prereqs
    exit 0
    ;;
esac

[ -n "${ROOT:-}" ] || exit 0
case "$ROOT" in
  /dev/*) ;;
  *) exit 0 ;;
esac

ATTENTE_MAX="${VAULT_INITRAMFS_ATTENTE_MAX_S:-120}"
i=0
while [ ! -b "$ROOT" ] && [ "$i" -lt "$ATTENTE_MAX" ]; do
  sleep 1
  i=$((i + 1))
done
