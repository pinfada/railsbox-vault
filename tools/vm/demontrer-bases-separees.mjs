// Expérience limitée à un conteneur jetable sans réseau ni montage : aucune donnée du coffre.
// Elle ne modifie pas la fabrication ni le runtime. Les noms cache/queue sont ceux de la fixture.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const image = process.argv[2];
if (!image)
  throw new Error(
    "Indiquer l'image de test Rails contenant PostgreSQL et les schémas cache/queue.",
  );
const hook = readFileSync(
  new URL("../build-reference-image/guest/connexions-postgresql.rb", import.meta.url),
  "utf8",
);
const constat = readFileSync(
  new URL("../build-reference-image/guest/constater-bases-postgresql.rb", import.meta.url),
  "utf8",
);
const inventaire = readFileSync(
  new URL("../build-reference-image/guest/inventorier-bases-postgresql.rb", import.meta.url),
  "utf8",
);
const planificateur = readFileSync(
  new URL("../build-reference-image/guest/planifier-migrations-multiples.rb", import.meta.url),
  "utf8",
);
const script = `set -eu
cd /app
test -f db/cache_schema.rb && test -f db/queue_schema.rb
export RAILS_ENV=production RACK_ENV=production BUNDLE_GEMFILE=/app/Gemfile BUNDLE_PATH=/app/vendor/bundle
export SECRET_KEY_BASE_DUMMY=1
sh /opt/vault/postgresql.sh preparer
DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"
export DATABASE_URL
export VAULT_BASES_SECONDAIRES=cache,queue
if [ "\${VAULT_TEST_SANS_URL:-0}" = 1 ]; then
  sed -i '/^[[:space:]]*url:.*DATABASE_URL/d' config/database.yml
fi
cat > /tmp/vault-test-connexions.rb <<'RUBY'
${hook}
RUBY
export RUBYOPT="-r/opt/vault/durabilite-rails.rb -r/tmp/vault-test-connexions.rb"
trap 'code=$?; if [ "$code" -ne 0 ] && [ -f /tmp/preuve.log ]; then tail -n 30 /tmp/preuve.log >&2; fi' EXIT
bundle exec ruby bin/rails db:prepare > /tmp/preuve.log 2>&1
mkdir -p db/cache_migrate db/queue_migrate
cat > db/cache_migrate/20261002000000_vault_test_cache.rb <<'RUBY'
class VaultTestCache < ActiveRecord::Migration[8.1]
  def change
    create_table(:vault_test_cache) { |t| t.string :value }
  end
end
RUBY
cat > db/queue_migrate/20261002000000_vault_test_queue.rb <<'RUBY'
class VaultTestQueue < ActiveRecord::Migration[8.1]
  def change
    create_table(:vault_test_queue) { |t| t.string :value }
  end
end
RUBY
bundle exec ruby bin/rails db:migrate:cache >> /tmp/preuve.log 2>&1
bundle exec ruby bin/rails db:migrate:queue >> /tmp/preuve.log 2>&1
cache=$(psql -X -A -t -h /run/postgresql -U vault -d vault_cache -c "SELECT (to_regclass('public.vault_test_cache') IS NOT NULL)::int")
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_queue') IS NOT NULL)::int")
[ "$cache|$queue" = '1|1' ]
cat > /tmp/vault-inventorier-bases.rb <<'RUBY'
${inventaire}
RUBY
cat > /tmp/vault-planifier-bases.rb <<'RUBY'
${planificateur}
RUBY
ruby /tmp/vault-inventorier-bases.rb primary cache queue > /tmp/vault-ancien.json
cat > db/cache_migrate/20261003000000_vault_test_reprise_cache.rb <<'RUBY'
class VaultTestRepriseCache < ActiveRecord::Migration[8.1]
  def change
    create_table(:vault_test_reprise_cache) { |t| t.string :value }
  end
end
RUBY
cat > db/queue_migrate/20261004000000_vault_test_reprise_queue.rb <<'RUBY'
class VaultTestRepriseQueue < ActiveRecord::Migration[8.1]
  def change
    raise "Interruption de test" if ENV["VAULT_TEST_INTERROMPRE"] == "1"
    create_table(:vault_test_reprise_queue) { |t| t.string :value }
  end
end
RUBY
if VAULT_TEST_INTERROMPRE=1 bundle exec ruby bin/rails db:migrate >> /tmp/preuve.log 2>&1; then
  echo "La migration aurait dû échouer" >&2
  exit 1
fi
cache=$(psql -X -A -t -h /run/postgresql -U vault -d vault_cache -c "SELECT (to_regclass('public.vault_test_reprise_cache') IS NOT NULL)::int")
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_reprise_queue') IS NOT NULL)::int")
[ "$cache|$queue" = '1|0' ]
ruby /tmp/vault-inventorier-bases.rb primary cache queue > /tmp/vault-intermediaire.json
bundle exec ruby bin/rails db:migrate >> /tmp/preuve.log 2>&1
cache=$(psql -X -A -t -h /run/postgresql -U vault -d vault_cache -c "SELECT (to_regclass('public.vault_test_reprise_cache') IS NOT NULL)::int")
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_reprise_queue') IS NOT NULL)::int")
cat > /tmp/vault-constater-bases.rb <<'RUBY'
${constat}
RUBY
primary=$(psql -X -A -t -h /run/postgresql -U vault -d vault -c "SELECT COALESCE(MAX(version::numeric), 0)::text FROM schema_migrations")
ruby /tmp/vault-inventorier-bases.rb primary cache queue > /tmp/vault-inventaire.json
ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-ancien.json /tmp/vault-inventaire.json - | grep -Fq '"issue":"demarrer"'
ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-intermediaire.json /tmp/vault-inventaire.json /tmp/vault-inventaire.json | grep -Fq '"issue":"reprendre"'
ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-inventaire.json /tmp/vault-inventaire.json /tmp/vault-inventaire.json | grep -Fq '"issue":"achevee"'
if ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-intermediaire.json /tmp/vault-inventaire.json - > /tmp/plan-invalide 2>&1; then exit 1; fi
grep -Fq 'modification sans intention' /tmp/plan-invalide
if ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-ancien.json /tmp/vault-ancien.json /tmp/vault-inventaire.json > /tmp/plan-invalide 2>&1; then exit 1; fi
grep -Fq 'intention différente' /tmp/plan-invalide
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); v=i.fetch("migrations").fetch("cache"); v.delete("20261002000000"); i.fetch("schemas")["cache"]=v.max_by(&:to_i) || "0"; File.write(ARGV[1],JSON.generate(i))' /tmp/vault-intermediaire.json /tmp/vault-migration-absente.json
if ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-migration-absente.json /tmp/vault-inventaire.json /tmp/vault-inventaire.json > /tmp/plan-invalide 2>&1; then exit 1; fi
grep -Fq 'migration antérieure manquante' /tmp/plan-invalide
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); i.fetch("schemas").delete("queue"); i.fetch("migrations").delete("queue"); File.write(ARGV[1],JSON.generate(i))' /tmp/vault-inventaire.json /tmp/vault-base-retiree.json
if ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-ancien.json /tmp/vault-base-retiree.json - > /tmp/plan-invalide 2>&1; then exit 1; fi
grep -Fq 'bases ajoutées ou retirées' /tmp/plan-invalide
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); v=i.fetch("migrations").fetch("primary"); abort if v.include?("1") || i.fetch("schemas").fetch("primary").to_i <= 1; v << "1"; File.write(ARGV[1],JSON.generate(i))' /tmp/vault-intermediaire.json /tmp/vault-migration-inattendue.json
if ruby /tmp/vault-planifier-bases.rb /tmp/vault-ancien.json /tmp/vault-migration-inattendue.json /tmp/vault-inventaire.json /tmp/vault-inventaire.json > /tmp/plan-invalide 2>&1; then exit 1; fi
grep -Fq 'migration inattendue' /tmp/plan-invalide
if ruby /tmp/vault-inventorier-bases.rb primary absente > /tmp/vault-inventaire-invalide.json 2>/dev/null; then exit 1; fi
if [ -s /tmp/vault-inventaire-invalide.json ]; then exit 1; fi
if ruby /tmp/vault-inventorier-bases.rb primary cache cache > /tmp/vault-inventaire-invalide.json 2>/dev/null; then exit 1; fi
if [ -s /tmp/vault-inventaire-invalide.json ]; then exit 1; fi
ruby -rjson -e 'i = JSON.parse(File.read(ARGV[0])); File.write(ARGV[1], JSON.generate(i.fetch("schemas"))); File.write(ARGV[2], JSON.generate(i.fetch("migrations")))' /tmp/vault-inventaire.json /tmp/vault-schemas.json /tmp/vault-migrations.json
ruby -rjson -e 'i = JSON.parse(File.read(ARGV[0])); abort unless i.fetch("migrations").fetch("cache").include?("20261002000000") && i.fetch("schemas").fetch("cache") == "20261003000000"' /tmp/vault-inventaire.json
ruby /tmp/vault-constater-bases.rb /tmp/vault-schemas.json /tmp/vault-migrations.json > /tmp/vault-constat.log
grep -Fq '[schema] bases ' /tmp/vault-constat.log
psql -X -q -h /run/postgresql -U vault -d vault_cache -c "DELETE FROM schema_migrations WHERE version='20261002000000'"
if ruby /tmp/vault-constater-bases.rb /tmp/vault-schemas.json /tmp/vault-migrations.json > /tmp/vault-constat.log 2>&1; then exit 1; fi
grep -Fq 'migration manquante : cache' /tmp/vault-constat.log
psql -X -q -h /run/postgresql -U vault -d vault_cache -c "INSERT INTO schema_migrations (version) VALUES ('20261002000000')"
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); v=i.fetch("migrations").fetch("cache"); v.delete("20261003000000"); i.fetch("schemas")["cache"]=v.max_by(&:to_i) || "0"; File.write(ARGV[1],JSON.generate(i.fetch("schemas"))); File.write(ARGV[2],JSON.generate(i.fetch("migrations")))' /tmp/vault-inventaire.json /tmp/vault-schemas.json /tmp/vault-migrations.json
if ruby /tmp/vault-constater-bases.rb /tmp/vault-schemas.json /tmp/vault-migrations.json > /tmp/vault-constat.log 2>&1; then exit 1; fi
grep -Fq 'migration inattendue : cache' /tmp/vault-constat.log
if grep -Fq '[schema] bases ' /tmp/vault-constat.log; then exit 1; fi
printf '{"primary":"%s","absente":"0"}' "$primary" > /tmp/vault-schemas.json
printf '{"primary":["%s"],"absente":[]}' "$primary" > /tmp/vault-migrations.json
if ruby /tmp/vault-constater-bases.rb /tmp/vault-schemas.json /tmp/vault-migrations.json > /tmp/vault-constat.log 2>&1; then exit 1; fi
if grep -Fq '[schema] bases ' /tmp/vault-constat.log; then exit 1; fi
printf '%s|%s\\n' "$cache" "$queue"
`;
const resultat = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--network",
    "none",
    "-i",
    "-e",
    `VAULT_TEST_SANS_URL=${process.env.VAULT_TEST_SANS_URL ?? "0"}`,
    "--entrypoint",
    "sh",
    image,
    "-s",
  ],
  { input: script, encoding: "utf8", timeout: 240000, maxBuffer: 1024 * 1024 },
);
if (resultat.error || resultat.status !== 0) {
  throw new Error(
    `L'expérience n'a pas abouti : ${resultat.error?.message ?? resultat.stderr}\n${resultat.stdout.slice(-3000)}`,
  );
}
const resultatSql = resultat.stdout.trim().split(/\r?\n/).at(-1);
if (resultatSql !== "1|1") throw new Error(`Résultat différent de l'hypothèse : ${resultatSql}`);
console.log(
  "Bases séparées : migrations de même version appliquées ; plan et reprise après échec vérifiés (1|0 puis 1|1).",
);
