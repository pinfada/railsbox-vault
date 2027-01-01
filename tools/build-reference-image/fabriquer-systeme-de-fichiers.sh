#!/bin/bash
# Lit une archive tar sur l'entrée standard, en extrait un sous-arbre, et en
# fabrique une image de système de fichiers dans /sortie.
#
#   fabriquer <nom-de-sortie> <ext2|ext4> <sous-arbre|.> [taille-Mio]
#
# Sans taille explicite, elle est calculée sur la taille du contenu plus une
# marge : un système de fichiers trop juste échoue à la première écriture du
# guest, un système trop large gonfle l'artefact que tous les visiteurs
# téléchargent.
#
# Le noyau et l'initrd sont recopiés dans /sortie quand ils sont présents dans
# l'arbre : ils ne peuvent pas être extraits d'une image ext4 par l'hôte.
set -euo pipefail

# shellcheck source=figer-le-disque.sh
. /usr/local/lib/vault/figer-le-disque.sh

# Identifiants FIXES du rootfs, un disque livré (#212).
UUID_ROOTFS=1e40098a-01d2-4278-8894-1341c38172f8
HACHAGE_ROOTFS=c0c7e163-d542-43b7-9fb1-4d1a98eecdd6

NOM="${1:?nom de sortie attendu}"
TYPE="${2:?type de systeme de fichiers attendu (ext2|ext4)}"
SOUS_ARBRE="${3:-.}"
TAILLE_MIB="${4:-}"

MARGE_POURCENT="${MARGE_POURCENT:-25}"
MARGE_MIB="${MARGE_MIB:-96}"
BLOC="${BLOC:-4096}"

case "$TYPE" in
  ext2 | ext4) ;;
  *)
    echo "type de systeme de fichiers non gere : $TYPE" >&2
    exit 2
    ;;
esac

TRAVAIL="$(mktemp -d)"
trap 'rm -rf "$TRAVAIL"' EXIT

echo "[fabriquer] extraction de l'archive (sous-arbre : $SOUS_ARBRE)…" >&2
mkdir -p "$TRAVAIL/racine"
if [ "$SOUS_ARBRE" = "." ]; then
  tar -x -C "$TRAVAIL/racine" --exclude='dev/*' --exclude='proc/*' --exclude='sys/*'
  ARBRE="$TRAVAIL/racine"
else
  tar -x -C "$TRAVAIL/racine" "$SOUS_ARBRE"
  ARBRE="$TRAVAIL/racine/$SOUS_ARBRE"
fi

[ -d "$ARBRE" ] || {
  echo "[fabriquer] sous-arbre absent de l'archive : $SOUS_ARBRE" >&2
  exit 1
}

# Noyau et initrd : extraits AVANT la fabrication, sinon ils ne sont plus
# atteignables que depuis le guest.
BOOT_EXTRAIT=0
for motif in "$ARBRE"/boot/vmlinuz-* "$ARBRE"/boot/initrd.img-*; do
  [ -e "$motif" ] || continue
  case "$(basename "$motif")" in
    vmlinuz-*) cp "$motif" "/sortie/$NOM-vmlinuz" ;;
    initrd.img-*) cp "$motif" "/sortie/$NOM-initrd" ;;
  esac
  BOOT_EXTRAIT=1
done

# v86 reçoit le noyau et l'initrd séparément : le guest ne lit jamais /boot.
if [ "$BOOT_EXTRAIT" = 1 ]; then
  rm -rf "$ARBRE/boot"
fi

if [ -z "$TAILLE_MIB" ]; then
  UTILISE_MIB="$(mio_de_l_arbre "$ARBRE" "$BLOC")"
  TAILLE_MIB=$((UTILISE_MIB + UTILISE_MIB * MARGE_POURCENT / 100 + MARGE_MIB))
fi

echo "[fabriquer] $NOM.$TYPE : ${TAILLE_MIB} Mio ($TYPE, blocs de $BLOC octets)…" >&2
rm -f "/sortie/$NOM.$TYPE"
# ext4 : tables d'inodes et journal initialisés ICI, pas par le fil `ext4lazyinit`
# du guest après chaque montage — sinon le noyau écrit en tâche de fond, émet des
# barrières que nulle requête n'a demandées et fausse la mesure du prix d'un commit
# (#209). Le journal lui-même est le défaut de `mke2fs -t ext4` (has_journal).
OPTIONS_EXT=()
ETENDUES="hash_seed=$HACHAGE_ROOTFS"
if [ "$TYPE" = "ext4" ]; then
  OPTIONS_EXT=(-O has_journal)
  ETENDUES="lazy_itable_init=0,lazy_journal_init=0,$ETENDUES"
fi

# `docker create` ajoute ces entrées au moment de l'export : leur `mtime` est celui de l'instant.
for ajout in .dockerenv dev etc etc/hostname etc/hosts etc/mtab etc/resolv.conf; do
  if [ -e "$ARBRE/$ajout" ] || [ -L "$ARBRE/$ajout" ]; then
    touch -h -m -d "@$DATE_FIGEE" "$ARBRE/$ajout"
  fi
done

E2FSPROGS_FAKE_TIME="$DATE_FIGEE" mke2fs -q -t "$TYPE" -b "$BLOC" -U "$UUID_ROOTFS" \
  "${OPTIONS_EXT[@]}" -E "$ETENDUES" -d "$ARBRE" "/sortie/$NOM.$TYPE" "${TAILLE_MIB}M"
figer_les_dates "/sortie/$NOM.$TYPE"

# Une image que e2fsck refuse n'est pas une image : le guest ne la monterait pas
# et l'échec n'apparaîtrait qu'au boot, sans diagnostic exploitable.
e2fsck -fn "/sortie/$NOM.$TYPE" > /dev/null
relever_espace_libre "/sortie/$NOM.$TYPE"

echo "[fabriquer] $NOM.$TYPE prete ($(stat -c%s "/sortie/$NOM.$TYPE") octets)" >&2
