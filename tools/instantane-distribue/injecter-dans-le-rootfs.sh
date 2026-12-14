#!/bin/sh
# BANC LOCAL de l'instantané distribué (#349, ADR 0058) : pose les pièces guest de cette tranche dans
# une COPIE d'un rootfs déjà construit, sans Docker. La CI, elle, les reçoit de `guest.Dockerfile`.
#
#   sh tools/instantane-distribue/injecter-dans-le-rootfs.sh <rootfs.ext4 source> <rootfs.ext4 cible>
#
# Sous Linux ou WSL (debugfs et e2fsck d'e2fsprogs). La source n'est jamais écrite.
set -eu
source="$1"
cible="$2"
ici="$(cd "$(dirname "$0")" && pwd)"
guest="$ici/../build-reference-image/guest"
travail="$(mktemp -d)"
trap 'rm -rf "$travail"' EXIT

cp "$source" "$cible"
debugfs -R "cat /opt/vault/env.sh" "$cible" 2>/dev/null > "$travail/env.sh"
if ! grep -q reensemencement-rails "$travail/env.sh"; then
  sed -i 's#^export RUBYOPT=-r/opt/vault/durabilite-rails.rb$#&\nexport RUBYOPT="$RUBYOPT -r/opt/vault/reensemencement-rails.rb"#' "$travail/env.sh"
fi
for fichier in guest-init.sh start-app.sh lancer-application.sh schema-du-volume.sh \
    serial-bridge.py controle_du_coffre.py reensemencement-rails.rb; do
  tr -d '\r' < "$guest/$fichier" > "$travail/$fichier"
done
cp "$guest/canal-parametres.py" "$travail/canal_parametres.py"
cp "$guest/stockage-parametres.py" "$travail/stockage_parametres.py"
cp "$ici/../../src/vm/noms-reserves-parametres.json" "$travail/"
for local in "$travail"/*; do
  fichier=${local##*/}
  mode=0100644
  case "$fichier" in guest-init.sh) mode=0100755 ;; esac
  debugfs -w -R "rm /opt/vault/$fichier" "$cible" 2>/dev/null || true
  debugfs -w -R "write $local /opt/vault/$fichier" "$cible"
  debugfs -w -R "sif /opt/vault/$fichier mode $mode" "$cible"
done
e2fsck -fn "$cible"
debugfs -R "cat /opt/vault/env.sh" "$cible" 2>/dev/null | grep RUBYOPT
