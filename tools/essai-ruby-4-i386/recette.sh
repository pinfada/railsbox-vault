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
