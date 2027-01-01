# shellcheck shell=bash
# Ce qui rend deux fabrications d'un DISQUE LIVRÉ identiques à l'octet (#212). Lu par les deux
# fabricants (`fabriquer-systeme-de-fichiers.sh`, `fabriquer-paquet-et-graine.sh`).
#
# Constaté en fabriquant deux fois de suite, même cache de couches, et rien d'autre :
#   - l'UUID et la graine de hachage des répertoires, tirés au hasard par `mke2fs` (ils changent aussi
#     les sommes de contrôle et l'ordre de lecture des répertoires) ;
#   - les dates du superbloc ;
#   - les dates `atime`, `ctime` et `crtime` de CHAQUE inode, héritées de l'extraction de l'archive ;
#   - le `mtime` des quelques entrées que `docker create` ajoute au rootfs.
#
# Les identifiants sont FIXES et PROPRES AUX DISQUES LIVRÉS (rootfs, paquet). La graine du volume de
# données n'en reçoit pas : elle devient un volume chez l'utilisateur.
#
# Le `mtime` des autres fichiers est GARDÉ : le cache Bootsnap du paquet le compare à ses entrées.

# 01/01/2026 00:00:00 UTC. `E2FSPROGS_FAKE_TIME` la donne à `mke2fs` et à `debugfs` à la place de
# l'horloge ; elle se pose commande par commande, jamais pour tout le script.
DATE_FIGEE=1767225600

# Dimensionne d'après le contenu de l'arbre. Les répertoires ont au moins un bloc et chaque
# nom réserve 512 octets pour les entrées de répertoire. On ne lit ni la taille des répertoires
# ni les blocs occupés sur l'hôte. Le couple périphérique/inode sert seulement à dédupliquer
# les données des liens durs. Les liens symboliques courts tiennent dans l'inode ext.
mio_de_l_arbre() {
  LC_ALL=C find "$1" -printf '%y %s %D %i %n\n' |
    LC_ALL=C awk -v bloc="$2" '
      { octets += 512 }
      $1 == "d" { octets += bloc; next }
      $1 == "f" || ($1 == "l" && $2 >= 60) {
        if ($5 == 1 || !vus[$3 ":" $4]++) {
          octets += int(($2 + bloc - 1) / bloc) * bloc
        }
      }
      END { printf "%.0f\n", int((octets + 1048575) / 1048576) }'
}

# Relève aussi les blocs réservés, que le nombre de blocs libres inclut.
relever_espace_libre() {
  local image="$1"
  LC_ALL=C dumpe2fs -h "$image" | awk -v image="${image##*/}" '
    /^Block size:/ { bloc = $3 }
    /^Free blocks:/ { libres = $3 }
    /^Reserved block count:/ { reserves = $4 }
    /^Free inodes:/ { inodes = $3 }
    END {
      printf "[espace libre] %s : %.0f octets libres, %.0f hors réserve, %.0f inodes libres\n",
        image, libres * bloc, (libres - reserves) * bloc, inodes
    }'
}

# sans_echec <sortie> <programme> <argument...> — écrit la sortie standard dans <sortie>, et échoue
# si le programme rend un code non nul (tué compris) OU écrit sur l'erreur standard autre chose que
# sa bannière de version : `debugfs` rend 0 quand l'un de ses ordres échoue.
sans_echec() {
  local sortie="$1" journal messages code=0
  shift
  journal="$(mktemp)"
  "$@" > "$sortie" 2> "$journal" || code=$?
  messages="$(sed "/^$1 [0-9]/d" "$journal")"
  rm -f "$journal"
  if [ "$code" -ne 0 ] || [ -n "$messages" ]; then
    echo "[figer] $1 a échoué (code $code) : ${messages:0:600}" >&2
    return 1
  fi
}

# figer_les_dates <image> — pose `atime`, `ctime` et `crtime` de la racine et de tout inode occupé.
# `mke2fs` les recopie de l'arbre extrait, où `ctime` ne se choisit pas : on les réécrit dans l'image.
# Les inodes 3 à 10 sont réservés par ext4 et datés par `mke2fs` lui-même.
figer_les_dates() {
  local image="$1" travail
  travail="$(mktemp -d)"
  sans_echec "$travail/description" dumpe2fs "$image" || return 1
  awk -v date="@$DATE_FIGEE" '
    /^Inode count:/ { total = $3 }
    /^  Free inodes:/ {
      sub(/^  Free inodes: */, "")
      n = split($0, plages, ", ")
      for (i = 1; i <= n; i++) {
        bornes = split(plages[i], b, "-")
        fin = bornes == 2 ? b[2] : b[1]
        for (k = b[1] + 0; k <= fin + 0; k++) libre[k] = 1
      }
    }
    END {
      for (k = 2; k <= total; k++) {
        if ((k == 2 || k >= 11) && !(k in libre)) {
          printf "set_inode_field <%d> atime %s\n", k, date
          printf "set_inode_field <%d> ctime %s\n", k, date
          printf "set_inode_field <%d> crtime %s\n", k, date
        }
      }
    }' "$travail/description" > "$travail/ordres" || return 1
  [ -s "$travail/ordres" ] || {
    echo "[figer] aucun inode à dater dans $image" >&2
    return 1
  }
  E2FSPROGS_FAKE_TIME="$DATE_FIGEE" sans_echec /dev/null debugfs -w -f "$travail/ordres" "$image" || {
    echo "[figer] dates non posées dans $image" >&2
    return 1
  }
  rm -rf "$travail"
}
