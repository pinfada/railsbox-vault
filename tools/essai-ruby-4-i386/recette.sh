#!/usr/bin/env bash
set -euo pipefail

# Le premier étage du guest possède déjà la base i386 épinglée, linux32,
# la vérification SHA-256 et les options de compilation. On l'arrête avant
# PostgreSQL et on reporte la vérification du Ruby installé dans l'étape suivante.
awk '
  /^    cd \/; rm -rf \/tmp\/ruby\*; \\$/ {
    nettoyage = $0
    if (getline != 1 || $0 != "    test \"$(ruby -e '\''print RUBY_VERSION'\'')\" = \"$RUBY_VERSION\"") exit 1
    sub(/; \\$/, "", nettoyage)
    print nettoyage
    termine = 1
    exit
  }
  /^FROM / && ++etages > 1 { exit 1 }
  { print }
  END { if (!termine || etages != 1) exit 1 }
' tools/build-reference-image/guest.Dockerfile

if [[ ${1-} == rootfs ]]; then
  # La recette d'origine fournit le noyau, l'initramfs et les bibliothèques
  # d'exécution. Seul le contrôle de version doit suivre l'ARG de l'essai.
  awk '
    /^FROM .* AS rootfs$/ { rootfs = 1 }
    /^FROM / && rootfs && $0 !~ / AS rootfs$/ { exit }
    !rootfs { next }
    /^RUN ldconfig && test / {
      print "ARG RUBY_VERSION"
      if (sub(/"3\.3\.12"$/, "\"$RUBY_VERSION\"")) controle = 1
    }
    { print }
    END { if (!controle) exit 1 }
  ' tools/build-reference-image/guest.Dockerfile
  echo 'COPY --chmod=0755 tools/essai-ruby-4-i386/init-ruby.sh /opt/vault/init-ruby.sh'
fi
