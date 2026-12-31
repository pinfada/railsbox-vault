#!/bin/sh
# Script `local-top` de l'initramfs : désigne la racine par le CÂBLAGE des disques, pas par leur nom
# ni par leur contenu.
#
# Le noyau nomme `sda` et `sdb` dans l'ordre où la détection de chaque disque SE TERMINE, et cette
# détection est asynchrone : d'un boot à l'autre, le disque système (`hda`) peut recevoir `sdb` et le
# disque de données (`hdb`) recevoir `sda`. La ligne de commande dit `root=/dev/sda1` ; le noyau
# cherchait alors la partition 1 du disque de données, et tombait en `ALERT! /dev/sda1 does not
# exist` dans `(initramfs)` (#165).
#
# Ce qui ne change JAMAIS d'un boot à l'autre, c'est le câblage : le disque système est le MAÎTRE du
# premier canal (`hda` de v86, adresse SCSI `<hôte>:0:0:0`), le disque de données en est l'esclave
# (`hdb`, `<hôte>:0:1:0`). Le script cherche donc le disque `sd*` dont l'adresse finit par `:0:0:0`.
#
# Pourquoi PAS le contenu (« le seul disque qui porte une table de partitions ») : le contenu du
# disque de données appartient à la personne, et à quiconque lui fait restaurer une sauvegarde. Les
# 1024 premiers octets d'un ext4 sont libres : un MBR à deux partitions s'y écrit sans abîmer le
# système de fichiers, et le disque de données se ferait passer pour le disque système — sa
# partition 1 montée en racine, son `guest-init.sh` exécuté en PID 1, hors du rootfs dont le
# manifeste porte l'empreinte. Le câblage, lui, est posé par l'hôte et rien dans le guest ne le
# déplace.
#
# S'il ne s'appelle pas `sda`, la racine est corrigée par `/conf/param.conf`, que `run_scripts` relit
# après chaque script — le mécanisme prévu par initramfs-tools.
#
# Il ne décide rien quand la ligne de commande demande autre chose que `/dev/sda1`, et il n'échoue
# jamais : sans disque maître au bout de l'attente, il laisse la racine telle quelle, et le
# diagnostic habituel d'initramfs-tools s'affiche.
#
# Les trois variables `VAULT_RACINE_*` n'existent que pour l'épreuve unitaire, qui joue le script sur
# une arborescence factice (`tests/unit/guest-initramfs-racine.test.mjs`).
PREREQ=""
prereqs() { echo "$PREREQ"; }
case "$1" in
  prereqs)
    prereqs
    exit 0
    ;;
esac

[ "${ROOT}" = "/dev/sda1" ] || exit 0

SYS_BLOCK=${VAULT_RACINE_SYS_BLOCK:-/sys/block}
PARAM_CONF=${VAULT_RACINE_PARAM_CONF:-/conf/param.conf}
# Au-delà du délai de commande ATA (30 s) et de sa reprise : un disque lent reste un disque présent.
ATTENTE_S=${VAULT_RACINE_ATTENTE_S:-90}

# Le disque `sd*` câblé en maître du premier canal, une fois sa partition 1 lue par le noyau.
disque_systeme() {
  for bloc in "${SYS_BLOCK}"/sd*; do
    [ -d "${bloc}" ] || continue
    nom=${bloc##*/}
    for adresse in "${bloc}"/device/scsi_device/*:0:0:0; do
      [ -d "${adresse}" ] || continue
      [ -d "${bloc}/${nom}1" ] || continue
      echo "${nom}"
      return 0
    done
  done
  return 1
}

ecoule=0
until systeme=$(disque_systeme); do
  if [ "${ecoule}" -ge "${ATTENTE_S}" ]; then
    echo "[initramfs] racine : aucun disque maitre avec une partition 1 apres ${ATTENTE_S} s, racine laissee a ${ROOT}"
    exit 0
  fi
  sleep 1
  ecoule=$((ecoule + 1))
done

if [ "${systeme}" = "sda" ]; then
  echo "[initramfs] racine : le disque systeme (maitre du premier canal) est sda"
else
  echo "[initramfs] racine : le disque systeme (maitre du premier canal) est ${systeme}, pas sda : racine /dev/${systeme}1"
  echo "ROOT=/dev/${systeme}1" >> "${PARAM_CONF}"
fi
exit 0
