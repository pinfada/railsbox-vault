#!/bin/sh
# Prototype appelé seulement par le banc jetable. L'ancre de test simule le manifeste du Worker ;
# son transport authentifié vers le guest n'est pas encore raccordé au produit.
set -eu
set -f
[ "$#" -eq 7 ] || { echo '[migration] REFUS arguments invalides' >&2; exit 3; }
ancien=$1
cible=$2
intention=$3
planificateur=$4
inventorier=$5
repertoire=$6
ancre=$7

refuser() { echo "[migration] REFUS $*" >&2; exit 3; }
atomiser() {
  temporaire=$(mktemp "$2.tmp.XXXXXXXX") || return 1
  if ! cp "$1" "$temporaire" || ! chmod 600 "$temporaire" || ! mv -f "$temporaire" "$2"; then
    rm -f "$temporaire"
    return 1
  fi
  sync
}

noms=$(ruby -rjson -e 'i=JSON.parse(File.read(ARGV.fetch(0))); h=i.fetch("schemas"); abort unless h.is_a?(Hash) && (1..64).cover?(h.size) && h.key?("primary") && h.keys.all? { |n| /\A[a-z][a-z0-9_]{0,39}\z/.match?(n) }; puts h.keys.sort.join(" ")' "$cible") || refuser 'noms invalides'
set -- $noms
observe=$(mktemp "$repertoire/vault-observe.XXXXXXXX") || exit 3
trap 'rm -f "$observe"' EXIT
ruby "$inventorier" "$@" > "$observe" || refuser 'inventaire illisible'
marqueur=-
[ ! -e "$intention" ] || marqueur=$intention
plan=$(ruby "$planificateur" "$ancien" "$observe" "$cible" "$marqueur" "$ancre") || exit 3
issue=$(printf '%s' "$plan" | ruby -rjson -e 'puts JSON.parse(STDIN.read).fetch("issue")') || exit 3

case "$issue" in
  identique) echo '[migration] aucune'; exit 0 ;;
  demarrer)
    [ "${VAULT_AUTORISER_MIGRATION:-0}" = 1 ] || refuser 'migration non autorisée'
    atomiser "$cible" "$intention" || refuser 'intention non inscrite'
    ;;
  reprendre)
    [ "${VAULT_AUTORISER_MIGRATION:-0}" = 1 ] || refuser 'reprise non autorisée'
    ;;
  achevee) ;;
  *) refuser 'plan invalide' ;;
esac

if [ "$issue" != achevee ]; then
  echo '[migration] démarrage ou reprise'
  (cd /app && bundle exec ruby bin/rails db:migrate) || refuser 'échec Rails ; intention conservée'
  ruby "$inventorier" "$@" > "$observe" || refuser 'inventaire après migration illisible'
  plan=$(ruby "$planificateur" "$ancien" "$observe" "$cible" "$intention" "$ancre") || exit 3
  issue=$(printf '%s' "$plan" | ruby -rjson -e 'puts JSON.parse(STDIN.read).fetch("issue")') || exit 3
  [ "$issue" = achevee ] || refuser 'migration incomplète'
fi
atomiser "$cible" "$ancien" || refuser 'constat non inscrit'
rm -f "$intention"
sync
echo '[migration] achevée'
