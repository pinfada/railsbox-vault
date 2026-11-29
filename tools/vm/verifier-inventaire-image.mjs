// Vérifie l'image expérimentale dans un conteneur jetable, sans aucun montage du coffre.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const image = process.argv[2];
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image ?? "")) {
  throw new Error("Une étiquette railsbox-vault-experience est exigée.");
}
const verificateur = readFileSync(
  new URL("../build-reference-image/guest/constater-bases-postgresql.rb", import.meta.url),
  "utf8",
);
const preparateur = readFileSync(
  new URL("../build-reference-image/guest/preparer-bases-experimentales.rb", import.meta.url),
  "utf8",
);
const script = `set -eu
cp -a /graine/. /app/var/
sh /opt/vault/postgresql.sh demarrer
trap 'sh /opt/vault/postgresql.sh arreter >/dev/null' EXIT
cat > /tmp/constater.rb <<'RUBY'
${verificateur}
RUBY
cat > /tmp/preparer.rb <<'RUBY'
${preparateur}
RUBY
mkdir /tmp/vault-experience
ruby /tmp/preparer.rb /app/db/.vault-inventaire.json /tmp/vault-experience /tmp/constater.rb
test -s /tmp/vault-experience/vault-bases-experimentales.env
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); i.fetch("schemas")["primary"]="99999999999999"; File.write(ARGV[1],JSON.generate(i))' /app/db/.vault-inventaire.json /tmp/inventaire-invalide.json
if ruby /tmp/preparer.rb /tmp/inventaire-invalide.json /tmp/vault-experience /tmp/constater.rb > /tmp/constat-invalide.log 2>&1; then exit 1; fi
test ! -e /tmp/vault-experience/vault-bases-experimentales.env
if grep -Fq '[schema] inventaire ' /tmp/constat-invalide.log; then exit 1; fi
if ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); v=i.fetch("migrations").fetch("primary"); exit(v.any? { |n| n.to_i > 1 } && !v.include?("1") ? 0 : 1)' /app/db/.vault-inventaire.json; then
  psql -X -v ON_ERROR_STOP=1 -h /run/postgresql -U vault -d vault -c "INSERT INTO schema_migrations(version) VALUES ('1')" >/dev/null
  if ruby /tmp/preparer.rb /app/db/.vault-inventaire.json /tmp/vault-experience /tmp/constater.rb > /tmp/constat-surnumeraire.log 2>&1; then exit 1; fi
  grep -q 'migration inattendue' /tmp/constat-surnumeraire.log
fi
`;
const resultat = spawnSync(
  "docker",
  ["run", "--rm", "--network", "none", "-i", "--entrypoint", "sh", image, "-s"],
  { input: script, encoding: "utf8", timeout: 120000 },
);
if (resultat.error || resultat.status !== 0)
  throw new Error(`Vérification échouée : ${resultat.error?.message ?? resultat.stderr}`);
const ligne = resultat.stdout.split(/\r?\n/).find((texte) => texte.startsWith("[schema] bases "));
if (!ligne) throw new Error("Le constat des bases est absent.");
if (
  !resultat.stdout
    .split(/\r?\n/)
    .some((texte) => /^\[schema\] inventaire [a-f0-9]{64}$/.test(texte))
)
  throw new Error("L'empreinte constatée est absente.");
console.log(ligne);
