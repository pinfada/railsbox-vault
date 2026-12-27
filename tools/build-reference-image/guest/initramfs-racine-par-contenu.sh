#!/bin/sh
# Script `local-top` de l'initramfs : désigne la racine par le CONTENU des disques, pas par leur nom.
#
# Le noyau nomme `sda` et `sdb` dans l'ordre où la détection de chaque disque SE TERMINE, et cette
# détection est asynchrone : d'un boot à l'autre, le disque système (`hda`, deux partitions) peut
# recevoir `sdb` et le disque de données (`hdb`, sans table de partitions) recevoir `sda`. La ligne
# de commande dit `root=/dev/sda1` ; le noyau cherchait alors la partition 1 d'un disque qui n'en a
# pas, et tombait en `ALERT! /dev/sda1 does not exist` dans `(initramfs)` (#165).
#
# Le disque système est le SEUL à porter une table de partitions (ADR 0041) : c'est lui que ce script
# cherche. S'il ne s'appelle pas `sda`, la racine est corrigée par `/conf/param.conf`, que
# `run_scripts` relit après chaque script — le mécanisme prévu par initramfs-tools.
#
# Il ne décide rien quand la ligne de commande demande autre chose que `/dev/sda1`, et il n'échoue
# jamais : sans disque partitionné au bout de l'attente, il laisse la racine telle quelle, et le
# diagnostic habituel d'initramfs-tools s'affiche.
PREREQ=""
prereqs() { echo "$PREREQ"; }
case "$1" in
  prereqs)
    prereqs
    exit 0
    ;;
esac

[ "${ROOT}" = "/dev/sda1" ] || exit 0

# Au-delà du délai de commande ATA (30 s) et de sa reprise : un disque lent reste un disque présent.
ATTENTE_S=90

disque_systeme() {
  for bloc in /sys/block/sd*; do
    [ -d "${bloc}" ] || continue
    nom=${bloc##*/}
    if [ -d "${bloc}/${nom}1" ] && [ -d "${bloc}/${nom}2" ]; then
      echo "${nom}"
      return 0
    fi
  done
  return 1
}

ecoule=0
until systeme=$(disque_systeme); do
  [ "${ecoule}" -ge "${ATTENTE_S}" ] && {
    echo "[initramfs] racine : aucun disque partitionne apres ${ATTENTE_S} s, racine laissee a ${ROOT}"
    exit 0
  }
  sleep 1
  ecoule=$((ecoule + 1))
done

if [ "${systeme}" != "sda" ]; then
  echo "[initramfs] racine : le disque systeme est ${systeme}, pas sda : racine /dev/${systeme}1"
  echo "ROOT=/dev/${systeme}1" >> /conf/param.conf
fi
exit 0
