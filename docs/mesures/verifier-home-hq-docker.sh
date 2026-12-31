#!/usr/bin/env bash
set -euo pipefail

source_exterieure=$1
banc=$GITHUB_WORKSPACE
temoin=4b9781d6f8f5c53eac3b3fb65b655656ce5811f8
travail=$(mktemp -d)
git worktree add --detach "$travail/temoin" "$temoin"
mkdir "$travail/controle"
cp "$banc/tools/build-reference-image/guest/releve-fuseaux.rb" "$travail/controle/"
cat > "$travail/controle/lire.rb" <<'RUBY'
require "/app/config/environment"
puts "RUBYOPT=#{ENV.fetch("RUBYOPT")}"
puts JSON.generate(ReleveFuseaux.constat.merge(ruby: RUBY_VERSION, rails: Rails.version, octetsPointeur: [0].pack("J").bytesize))
RUBY

controler() (
  revision=$1
  cote=$2
  cd "$revision"
  npm ci
  npm run vm:fetch
  npm run image:build
  npm run app:paquet -- --retirer-precedent
  npm run app:paquet -- --source "$source_exterieure" --id home-hq --version 1.0.0

  mkdir "$travail/app-$cote" "$travail/graine-$cote"
  conteneur=$(docker create --platform linux/386 railsbox-vault-paquet:local)
  trap 'docker rm "$conteneur" >/dev/null' EXIT
  docker cp "$conteneur:/app/." "$travail/app-$cote"
  docker cp "$conteneur:/graine/." "$travail/graine-$cote"
  set -x
  docker run --rm --network none --platform linux/386 -e SECRET_KEY_BASE_DUMMY=1 \
    --mount "type=bind,src=$travail/app-$cote,dst=/app" \
    --mount "type=bind,src=$travail/graine-$cote,dst=/app/var" \
    --mount "type=bind,src=$travail/controle,dst=/controle,readonly" \
    --entrypoint /bin/sh railsbox-vault-reference-rootfs:local \
    -ec '. /opt/vault/env.sh; cd /app; exec ruby -r/controle/releve-fuseaux.rb /controle/lire.rb' \
    | tee "$travail/$cote.log"
  set +x
)

controler "$travail/temoin" avant
controler "$banc" apres
node --input-type=module - "$travail" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dossier = process.argv[2];
const lire = (cote) =>
  JSON.parse(readFileSync(dossier + "/" + cote + ".log", "utf8").trimEnd().split("\n").at(-1));
const avant = lire("avant");
const apres = lire("apres");
for (const releve of [avant, apres]) {
  assert.equal(releve.octetsPointeur, 4);
  assert.equal(releve.codePrecharge, true);
}
assert.deepEqual(
  [avant.precharge, avant.appels, avant.source],
  [true, 1, "TZInfo::DataSources::ZoneinfoDataSource"],
);
assert.deepEqual(
  [apres.precharge, apres.appels, apres.source, apres.versionDonnees],
  [false, 0, "TZInfo::DataSources::RubyDataSource", "1.2026.3"],
);
assert.deepEqual(apres.verrous, avant.verrous);
assert.deepEqual(apres.valeurs, avant.valeurs);
assert.equal(apres.listeSha256, avant.listeSha256);
assert.deepEqual([apres.ruby, apres.rails], [avant.ruby, avant.rails]);
console.log("home-hq : préchargement retiré, données Ruby actives, Gemfile et verrou identiques, valeurs et liste identiques.");
JS
