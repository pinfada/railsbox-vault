#!/bin/sh
# Init du guest (passé au noyau par `init=`), à la place de systemd.
#
# Il n'y a pas de réseau émulé sous v86 : la seule voie entre l'hôte et Rails
# est le port série. Cet init monte les pseudo-systèmes de fichiers, monte le
# paquet applicatif puis le disque de données, lance Puma, puis rend ttyS0 au
# pont série — qui devient le processus 1 pour le reste de la vie de la VM.
set -eu

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

mount -o remount,rw / 2>/dev/null || true
mountpoint -q /proc || mount -t proc proc /proc
mountpoint -q /sys || mount -t sysfs sysfs /sys
mountpoint -q /dev || mount -t devtmpfs devtmpfs /dev
mkdir -p /dev/pts /dev/shm /run /tmp /app /var/log
mountpoint -q /dev/pts || mount -t devpts devpts /dev/pts
mount -t tmpfs -o mode=1777 tmpfs /dev/shm 2>/dev/null || true
if ! {
  { mountpoint -q /run || mount -t tmpfs tmpfs /run; } &&
  awk '$2 == "/run" && $3 == "tmpfs" { trouve = 1 } END { exit !trouve }' /proc/mounts &&
  mkdir -m 0700 /run/vault-courriels
} 2>/dev/null; then
  echo "[init] boîte de courriels en mémoire indisponible"
fi
mount -t tmpfs tmpfs /tmp 2>/dev/null || true

hostname railsbox-vault-reference
ip link set lo up 2>/dev/null || ifconfig lo up 2>/dev/null || true
# `docker export` ne conserve pas /etc/hosts : Docker le monte à l'exécution.
printf '127.0.0.1\tlocalhost railsbox-vault-reference\n::1\tlocalhost\n' > /etc/hosts

# PAQUET APPLICATIF : seconde partition du disque système (#236, ADR 0041).
#
# `hda` porte une table de partitions composée par la coquille : /dev/sda1 est le rootfs (monté par
# le noyau), /dev/sda2 le paquet — le CODE de l'application. Il est monté en LECTURE-ÉCRITURE, et
# ces écritures sont ÉPHÉMÈRES : elles vivent dans le delta en RAM du tampon du disque système et
# disparaissent au boot à froid, sans erreur. Une application qui doit conserver quelque chose
# l'écrit sous /app/var, et nulle part ailleurs (SECURITY.md, #210).
#
# Pas de journal sur cette partition : il ne serait jamais rejoué, puisque rien de ce qui est écrit
# ici ne survit. Les options de durabilité de #209 s'appliquent au disque de DONNÉES, plus bas.
#
# Les deux disques sont désignés par leur RÔLE, pas par leur nom (#165). Le noyau nomme `sda` et
# `sdb` dans l'ordre où leur détection asynchrone se termine : le disque système peut être `sdb`, et
# l'initramfs a alors déjà monté la racine depuis `/dev/sdb1`. Le disque système est celui qui porte
# la racine ; le disque de données est l'AUTRE. Aucun des deux n'est deviné par son nom.
racine=""
while read -r source point _reste; do
  case "$point:$source" in
    /:/dev/sd[a-z]1) racine=$source ;;
  esac
done < /proc/mounts
disque_systeme=${racine%1}
disque_systeme=${disque_systeme#/dev/}
disque_donnees=""
for bloc in /sys/block/sd*; do
  nom=${bloc##*/}
  if [ -d "$bloc" ] && [ "$nom" != "$disque_systeme" ]; then
    disque_donnees=$nom
  fi
done
if [ -z "$disque_systeme" ] || [ -z "$disque_donnees" ]; then
  echo "[init] ECHEC : disques introuvables (systeme='$disque_systeme', donnees='$disque_donnees')"
  exec sh
fi
if [ "$disque_systeme" != sda ]; then
  echo "[init] noms des disques intervertis par le noyau : systeme=$disque_systeme, donnees=$disque_donnees"
fi
# Le canal des paramètres vérifie /app/var contre CE périphérique (tmpfs /run, neuf à chaque boot).
echo "/dev/$disque_donnees" > /run/vault-peripherique-de-donnees

if ! mountpoint -q /app; then
  echo "[init] montage du paquet applicatif /dev/${disque_systeme}2 sur /app (ecritures ephemeres)"
  mount -t ext4 -o rw "/dev/${disque_systeme}2" /app || {
    echo "[init] ECHEC : /dev/${disque_systeme}2 n'est pas un ext4 montable — aucun paquet applicatif"
    exec sh
  }
fi

# Les journaux de l'application vont sur un tmpfs : la partition du paquet a une marge RÉDUITE
# (+5 % + 16 Mio), et un journal qui grossit pendant une longue session la remplirait — or chaque
# bloc écrit entre dans le delta en RAM, donc dans l'instantané.
mkdir -p /app/log /app/tmp
mountpoint -q /app/log || mount -t tmpfs tmpfs /app/log

# DISQUE DE DONNÉES attaché en hdb par v86 : /dev/sdb, un ext4 AVEC journal
# (#209, ADR 0004 note du 13/09/2026). Les options par défaut sont celles que la
# durabilité exige : barrières actives (chaque commit du journal émet un FLUSH
# CACHE, acquitté après validation de la génération OPFS) et `data=ordered`. Le
# journal est rejoué ici, au montage, après un verrouillage ou une coupure. Ne
# jamais ajouter `nobarrier`, `data=writeback` ni `noload`. `errors=remount-ro`
# (revue #211, constat 5) : un système de fichiers en erreur CESSE d'écrire au
# lieu de continuer, si bien qu'une écriture qui réussit après un boot à froid
# dit quelque chose de l'état du disque.
if [ -L /app/var ]; then
  echo "[init] ECHEC : /app/var est un lien symbolique"
  exec sh
fi
if ! mountpoint -q /app/var; then
  echo "[init] montage du disque de donnees /dev/${disque_donnees} sur /app/var"
  mount -t ext4 -o barrier=1,data=ordered,errors=remount-ro "/dev/${disque_donnees}" /app/var || {
    echo "[init] ECHEC : /dev/${disque_donnees} n'est pas un ext4 montable — aucune donnee a servir"
    exec sh
  }
fi

# Anciens courriels, après montage et avant tout processus applicatif. Sans barre
# oblique finale : rm retire aussi un lien symbolique cassé et ne suit aucun lien.
if ! rm -rf -- /app/var/courrier 2>/dev/null; then
  echo "[init] échec de la suppression des anciens courriels"
fi

# L'ÉTAT du disque de données, relevé à CHAQUE boot (revue #211, constat 5) :
# options réellement montées, compteur d'erreurs persistant du superbloc (une
# erreur d'une session précédente y reste), lignes `EXT4-fs error` et
# `mounting unchecked` du noyau, rejeu du journal. Il est dit sur la série pour
# qui lit un diagnostic, et déposé dans /run (tmpfs, neuf à chaque boot) pour
# que l'application le publie et qu'un scénario de bout en bout l'asserte sans
# toucher au pont. La console du noyau n'est rendue muette qu'APRÈS : jusqu'ici,
# les erreurs du montage atteignent la série.
etat_disque=/run/vault-disque-de-donnees
{
  echo "options=$(grep ' /app/var ' /proc/mounts | cut -d ' ' -f 4)"
  echo "erreurs=$(cat /sys/fs/ext4/${disque_donnees}/errors_count 2>/dev/null || echo inconnu)"
  echo "alertes=$(dmesg 2>/dev/null | grep -c -E 'EXT4-fs error|mounting unchecked' || true)"
  echo "rejeu=$(dmesg 2>/dev/null | grep -c "EXT4-fs (${disque_donnees}): recovery complete" || true)"
} > "$etat_disque"
sed 's/^/[init] disque de donnees : /' "$etat_disque"
dmesg 2>/dev/null | grep 'EXT4-fs' | sed 's/^/[init] noyau : /' || true
# Muette avant l'application et le pont : un message du noyau intercalé dans le
# flux série corromprait une trame.
dmesg -n 1 2>/dev/null || true

# Le pont suit ces journaux ; ils doivent exister avant qu'il ne démarre.
touch /var/log/puma.log /var/log/bridge-err.log

# Le `secret_key_base` est FOURNI par le coffre (#351, ADR 0055) : tiré au premier boot, gardé sur le
# disque de données, propre à ce coffre. Exporté ICI pour que la migration et Puma l'héritent tous deux.
SECRET_KEY_BASE="$(sh /opt/vault/secret-du-coffre.sh /app/var 2>> /var/log/puma.log)"
export SECRET_KEY_BASE

# Le SCHÉMA des données est confronté au paquet AVANT Rails (#236 T2, ADR 0042) : une migration
# n'est jouée que si le paquet le dépasse, et Rails n'est PAS lancé si les données sont plus
# récentes que le code ou ne disent pas ce que le manifeste attend. Synchrone, et dit sur la série :
# le Worker de confiance relève ces lignes. Le pont démarre dans tous les cas — un guest qui refuse
# reste joignable, et son refus se lit au lieu de se deviner.
#
# POSTGRESQL (#343, ADR 0056), pour un paquet qui le déclare : démarré ICI, après le montage du
# disque de données qui porte son cluster et AVANT le schéma, dont les migrations passent par lui.
# Ses réglages sont relus par SHOW sur la connexion que Rails recevra ; un réglage affaibli, un
# cluster absent ou un serveur qui ne démarre pas empêchent Rails de partir, et la cause est dite
# sur la série (`[postgresql] REFUS …`). Un paquet sans marqueur est un paquet SQLite.
#
# Le relevé de mémoire des mesures E6 (#343) ne part que sous `vault.mesure-memoire=1`, que seul un
# harnais de mesure pose ; il lit /proc et écrit dans le journal que le pont relaie.
if tr ' ' '\n' < /proc/cmdline | grep -qx 'vault\.mesure-memoire=1'; then
  sh /opt/vault/mesure-memoire.sh &
fi
postgresql_refuse=non
if [ "$(cat /app/db/.vault-base-de-donnees 2>/dev/null || true)" = postgresql ]; then
  if ! sh /opt/vault/postgresql.sh demarrer || ! sh /opt/vault/postgresql.sh verifier; then
    postgresql_refuse=oui
  fi
fi

if [ "$postgresql_refuse" = oui ]; then
  echo "[init] application NON lancee : PostgreSQL n'a pas demarre avec des reglages durables"
elif tr ' ' '\n' < /proc/cmdline | grep -qx 'vault\.parametres=1'; then
  # Le canal privé lancera migrations et Puma après la fusion sur /dev/sdb.
  touch /run/vault-attend-parametres
else
  if sh /opt/vault/schema-du-volume.sh; then
    if [ "${VAULT_RELEVE_FUSEAUX:-0}" = 1 ]; then
      export VAULT_DISQUE_SYSTEME="$disque_systeme"
      # PID 1 n'a pas encore lancé le pont. Les lectures n'ajoutent aucun processus.
      {
        read -r instant _reste < /proc/uptime
        printf '%s\n' "$instant"
        read -r cpu < /proc/stat
        printf '%s\n' "$cpu"
        while read -r majeur mineur disque compteurs; do
          if [ "$disque" = "$disque_systeme" ]; then
            printf '%s\n' "$compteurs"
            break
          fi
        done < /proc/diskstats
      } > /run/vault-releve-lancement || true
    fi
    echo "[init] lancement de l'application"
    ( code=0; sh /opt/vault/start-app.sh || code=$?
      if [ ! -e /run/vault-redemarre-puma ]; then
        echo "[vault] application arretee (code $code)"
      fi ) >> /var/log/puma.log 2>&1 &
  else
    echo "[init] application NON lancee : le schema des donnees l'interdit"
  fi
fi

echo "[init] pont serie actif sur ttyS0"
# `raw` : en mode canonique le tty tronque les lignes au-delà de 4096
# caractères, or une trame base64 est bien plus longue. `-echo` : sans lui,
# chaque trame reçue est renvoyée en écho et corrompt le flux de réponse.
stty -F /dev/ttyS0 raw -echo -echonl -iexten cs8 -parenb

# Pas d'`exec` : le pont est le processus 1, et un processus 1 qui se termine
# provoque une panique du noyau. Le message de panique remplacerait alors le
# diagnostic — c'est exactement ce qui est arrivé le 2026-08-23, où
# `python3-minimal` privait le pont de `http.client` sans que rien ne le dise.
python3 /opt/vault/serial-bridge.py < /dev/ttyS0 > /dev/ttyS0 2> /var/log/bridge-err.log
code=$?
{
  echo "[init] ECHEC : le pont serie s'est arrete (code $code)"
  tail -n 40 /var/log/bridge-err.log 2>/dev/null
  echo "[init] la VM reste en vie pour que ce diagnostic soit lisible"
} > /dev/ttyS0 2>&1
while true; do sleep 3600; done
