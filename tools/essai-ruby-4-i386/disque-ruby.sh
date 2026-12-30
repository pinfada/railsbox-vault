#!/usr/bin/env bash
set -euo pipefail

dossier=$(realpath -m "${1:?dossier de sortie attendu}")
mkdir -p "$dossier"
contexte=$(mktemp -d)
conteneur=
trap 'rm -rf "$contexte"; if [[ -n "$conteneur" ]]; then docker rm "$conteneur" >/dev/null; fi' EXIT

reference=tools/build-reference-image
bash tools/essai-ruby-4-i386/recette.sh rootfs > "$contexte/Dockerfile"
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

# Le harnais garde la géométrie à deux disques. La sonde ne monte pas ces espaces vides.
truncate -s 1M "$dossier/vide.img"
for nom in seabios.bin vgabios.bin; do
  cp "vendor/v86/artefacts/$nom" "$dossier/"
done
