#!/usr/bin/env bash
set -euo pipefail

dossier=$(realpath -m "${1:?dossier de sortie attendu}")
mode=${2:-rootfs}
mkdir -p "$dossier"
contexte=$(mktemp -d)
conteneur=
trap 'rm -rf "$contexte"; if [[ -n "$conteneur" ]]; then docker rm "$conteneur" >/dev/null; fi' EXIT

reference=tools/build-reference-image
bash tools/essai-ruby-4-i386/recette.sh "$mode" > "$contexte/Dockerfile"
cp "$reference/guest.Dockerfile.dockerignore" "$contexte/Dockerfile.dockerignore"
echo '!tools/essai-ruby-4-i386/init-ruby.sh' >> "$contexte/Dockerfile.dockerignore"

docker build --platform linux/386 --target rootfs --progress plain \
  --build-arg RUBY_VERSION --build-arg RUBY_URL --build-arg RUBY_SHA256 \
  -f "$contexte/Dockerfile" -t essai-ruby-rootfs:local .
docker build --progress plain -f "$reference/diskbuilder.Dockerfile" -t essai-ruby-fabricant:local .

sources="$reference/sources.json"
conteneur=$(docker create --platform linux/386 essai-ruby-rootfs:local)
docker export "$conteneur" | docker run --rm -i --network none \
  -v "$dossier:/sortie" \
  -e "MARGE_POURCENT=$(jq -er .disk.rootfsMarginPercent "$sources")" \
  -e "MARGE_MIB=$(jq -er .disk.rootfsMarginMiB "$sources")" \
  -e "BLOC=$(jq -er .disk.blockSize "$sources")" \
  essai-ruby-fabricant:local ruby ext4 .

if [[ $mode == rails ]]; then
  docker rm "$conteneur" >/dev/null
  conteneur=
  docker run --rm --network none --platform linux/386 essai-ruby-rootfs:local du -sb /usr/local |
    cut -f1 > "$dossier/runtime-octets.txt"

  IFS=$'\t' read -r arbre schema < <(node tools/essai-ruby-4-i386/source-rails.mjs)
  trap 'rm -rf "$contexte" "$arbre"; if [[ -n "$conteneur" ]]; then docker rm "$conteneur" >/dev/null; fi' EXIT
  docker build --platform linux/386 --target disque-app --progress plain \
    --build-arg RUBY_VERSION --build-arg RUBY_URL --build-arg RUBY_SHA256 \
    --build-arg "SCHEMA_DE_L_APPLICATION=$schema" --build-arg BASE_DE_DONNEES=sqlite3 \
    --build-context "application=$arbre" \
    -f "$contexte/Dockerfile" -t essai-ruby-paquet:local .
  conteneur=$(docker create --platform linux/386 essai-ruby-paquet:local)
  docker export "$conteneur" | docker run --rm -i --network none \
    -v "$dossier:/sortie" -e "BLOC=$(jq -er .disk.blockSize "$sources")" \
    --entrypoint /usr/local/bin/fabriquer-paquet essai-ruby-fabricant:local \
    "$(jq -er .disk.appDiskMiB "$sources")"
  exit
fi

# Le harnais garde la géométrie à deux disques. La sonde ne monte pas ces espaces vides.
truncate -s 1M "$dossier/vide.img"
