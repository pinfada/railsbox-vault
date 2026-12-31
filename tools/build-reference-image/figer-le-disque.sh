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

# figer_les_dates <image> — pose `atime`, `ctime` et `crtime` de la racine et de tout inode occupé.
# `mke2fs` les recopie de l'arbre extrait, où `ctime` ne se choisit pas : on les réécrit dans l'image.
# Les inodes 3 à 10 sont réservés par ext4 et datés par `mke2fs` lui-même.
figer_les_dates() {
  local image="$1" ordres erreurs
  ordres="$(mktemp)"
  dumpe2fs "$image" 2>/dev/null | awk -v date="@$DATE_FIGEE" '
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
    }' > "$ordres"
  [ -s "$ordres" ] || {
    echo "[figer] aucun inode à dater dans $image" >&2
    return 1
  }
  # `debugfs` rend 0 même quand un ordre échoue : tout ce qu'il écrit sur l'erreur standard, hormis
  # sa bannière de version, est un échec.
  erreurs="$(E2FSPROGS_FAKE_TIME="$DATE_FIGEE" debugfs -w -f "$ordres" "$image" 2>&1 > /dev/null |
    grep -v '^debugfs [0-9]' || true)"
  rm -f "$ordres"
  [ -z "$erreurs" ] || {
    echo "[figer] dates non posées dans $image : ${erreurs:0:600}" >&2
    return 1
  }
}
