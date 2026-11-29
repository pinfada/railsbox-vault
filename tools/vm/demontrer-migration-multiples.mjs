// Migration expérimentale dans une copie jetable de l'image ; aucun coffre utilisateur.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const image = process.argv[2];
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image ?? ""))
  throw new Error("Une image expérimentale est requise.");
const lire = (nom) =>
  readFileSync(new URL(`../build-reference-image/guest/${nom}`, import.meta.url), "utf8");
const script = `set -eu
trap 'code=$?; if [ "$code" -ne 0 ]; then cat /tmp/refus.log /tmp/reprise.log 2>/dev/null || true; fi' EXIT
cd /app
cp -a /graine/. /app/var/
sh /opt/vault/postgresql.sh demarrer
export RAILS_ENV=production RACK_ENV=production BUNDLE_GEMFILE=/app/Gemfile BUNDLE_PATH=/app/vendor/bundle SECRET_KEY_BASE_DUMMY=1
DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"; export DATABASE_URL
export VAULT_BASES_SECONDAIRES=cache,queue
cat > /tmp/connexions.rb <<'RUBY'
${lire("connexions-postgresql.rb")}
RUBY
export RUBYOPT="-r/opt/vault/durabilite-rails.rb -r/tmp/connexions.rb"
cat > /tmp/inventorier.rb <<'RUBY'
${lire("inventorier-bases-postgresql.rb")}
RUBY
cat > /tmp/planifier.rb <<'RUBY'
${lire("planifier-migrations-multiples.rb")}
RUBY
cat > /tmp/migrer.sh <<'SHELL'
${lire("migrer-bases-experimentales.sh")}
SHELL
mkdir -p db/cache_migrate db/queue_migrate
test -f /app/var/.vault-inventaire.json
cmp /app/db/.vault-inventaire.json /app/var/.vault-inventaire.json
ruby /tmp/inventorier.rb primary cache queue > /tmp/inventaire-observe.json
ruby /tmp/planifier.rb /app/var/.vault-inventaire.json /tmp/inventaire-observe.json /app/db/.vault-inventaire.json - | grep -Fq '"issue":"identique"'
cp /app/var/.vault-inventaire.json /tmp/avant.json
cat > db/cache_migrate/20261002000000_vault_test_cache.rb <<'RUBY'
class VaultTestCache < ActiveRecord::Migration[8.1]
  def change
    create_table(:vault_test_cache) { |t| t.string :value }
  end
end
RUBY
cat > db/queue_migrate/20261003000000_vault_test_queue.rb <<'RUBY'
class VaultTestQueue < ActiveRecord::Migration[8.1]
  def change
    raise "Interruption de test" if ENV["VAULT_TEST_INTERROMPRE"] == "1"
    create_table(:vault_test_queue) { |t| t.string :value }
  end
end
RUBY
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); {"cache"=>"20261002000000","queue"=>"20261003000000"}.each { |n,v| i.fetch("migrations").fetch(n) << v; i.fetch("schemas")[n]=v }; File.write(ARGV[1],JSON.generate(i))' /tmp/avant.json /tmp/cible.json
ruby -rjson -rdigest -e 'a=JSON.parse(File.read(ARGV[0])); c=JSON.parse(File.read(ARGV[1])); h=->(i) { Digest::SHA256.hexdigest(JSON.generate(i.fetch("migrations").sort.to_h.transform_values(&:sort))) }; File.write(ARGV[2],JSON.generate({schemas:a.fetch("schemas"), intention:c.fetch("schemas"), empreinteInventaire:h.call(a), empreinteCible:h.call(c)}))' /tmp/avant.json /tmp/cible.json /tmp/ancre.json
run_migration() { sh /tmp/migrer.sh /app/var/.vault-inventaire.json /tmp/cible.json /app/var/.vault-intention-multibases.json /tmp/planifier.rb /tmp/inventorier.rb /tmp /tmp/ancre.json; }
cp /tmp/ancre.json /tmp/ancre-correcte.json
ruby -rjson -e 'a=JSON.parse(File.read(ARGV[0])); a.fetch("schemas")["cache"]="0"; File.write(ARGV[0],JSON.generate(a))' /tmp/ancre.json
if VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'inventaire différent du manifeste' /tmp/refus.log
test ! -e /app/var/.vault-intention-multibases.json
cp /tmp/ancre-correcte.json /tmp/ancre.json
ruby -rjson -e 'a=JSON.parse(File.read(ARGV[0])); a["empreinteInventaire"]="0"*64; File.write(ARGV[0],JSON.generate(a))' /tmp/ancre.json
if VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'inventaire différent du manifeste' /tmp/refus.log
test ! -e /app/var/.vault-intention-multibases.json
cp /tmp/ancre-correcte.json /tmp/ancre.json
ruby -rjson -e 'a=JSON.parse(File.read(ARGV[0])); a["empreinteCible"]="0"*64; File.write(ARGV[0],JSON.generate(a))' /tmp/ancre.json
if VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'paquet différent du manifeste' /tmp/refus.log
test ! -e /app/var/.vault-intention-multibases.json
cp /tmp/ancre-correcte.json /tmp/ancre.json
if run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'migration non autorisée' /tmp/refus.log
test ! -e /app/var/.vault-intention-multibases.json
if VAULT_AUTORISER_MIGRATION=1 VAULT_TEST_INTERROMPRE=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'intention conservée' /tmp/refus.log
test -s /app/var/.vault-intention-multibases.json
cmp /tmp/avant.json /app/var/.vault-inventaire.json
cache=$(psql -X -A -t -h /run/postgresql -U vault -d vault_cache -c "SELECT (to_regclass('public.vault_test_cache') IS NOT NULL)::int")
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_queue') IS NOT NULL)::int")
[ "$cache|$queue" = '1|0' ]
cp /app/var/.vault-intention-multibases.json /tmp/intention-attendue.json
cp /tmp/avant.json /app/var/.vault-intention-multibases.json
if VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'intention différente' /tmp/refus.log
cmp /tmp/avant.json /app/var/.vault-inventaire.json
cp /tmp/intention-attendue.json /app/var/.vault-intention-multibases.json
sh /opt/vault/postgresql.sh arreter
sh /opt/vault/postgresql.sh demarrer
if run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'reprise non autorisée' /tmp/refus.log
VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/reprise.log 2>&1
grep -Fq '[migration] achevée' /tmp/reprise.log
test ! -e /app/var/.vault-intention-multibases.json
cmp /tmp/cible.json /app/var/.vault-inventaire.json
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_queue') IS NOT NULL)::int")
[ "$queue" = 1 ]
cp /tmp/ancre.json /tmp/ancre-avec-intention.json
ruby -rjson -e 'a=JSON.parse(File.read(ARGV[0])); a.delete("intention"); File.write(ARGV[0],JSON.generate(a))' /tmp/ancre.json
if run_migration > /tmp/refus.log 2>&1; then exit 1; fi
grep -q 'intention du manifeste différente' /tmp/refus.log
cp /tmp/ancre-avec-intention.json /tmp/ancre.json
cp /tmp/cible.json /app/var/.vault-intention-multibases.json
run_migration > /tmp/reprise.log 2>&1
test ! -e /app/var/.vault-intention-multibases.json
run_migration > /tmp/reprise.log 2>&1
grep -Fq '[migration] aucune' /tmp/reprise.log
cp /app/var/.vault-inventaire.json /tmp/avant-coupure.json
cat > db/cache_migrate/20261004000000_vault_test_coupure_cache.rb <<'RUBY'
class VaultTestCoupureCache < ActiveRecord::Migration[8.1]
  def change
    create_table(:vault_test_coupure_cache) { |t| t.string :value }
  end
end
RUBY
cat > db/queue_migrate/20261005000000_vault_test_coupure_queue.rb <<'RUBY'
class VaultTestCoupureQueue < ActiveRecord::Migration[8.1]
  def change
    if ENV["VAULT_TEST_COUPURE"] == "1"
      raise "Parent inattendu" if Process.ppid <= 1
      Process.kill("KILL", Process.ppid)
      Process.kill("KILL", Process.pid)
    end
    create_table(:vault_test_coupure_queue) { |t| t.string :value }
  end
end
RUBY
ruby -rjson -e 'i=JSON.parse(File.read(ARGV[0])); {"cache"=>"20261004000000","queue"=>"20261005000000"}.each { |n,v| i.fetch("migrations").fetch(n) << v; i.fetch("schemas")[n]=v }; File.write(ARGV[1],JSON.generate(i))' /tmp/avant-coupure.json /tmp/cible.json
ruby -rjson -rdigest -e 'a=JSON.parse(File.read(ARGV[0])); c=JSON.parse(File.read(ARGV[1])); h=->(i) { Digest::SHA256.hexdigest(JSON.generate(i.fetch("migrations").sort.to_h.transform_values(&:sort))) }; File.write(ARGV[2],JSON.generate({schemas:a.fetch("schemas"), intention:c.fetch("schemas"), empreinteInventaire:h.call(a), empreinteCible:h.call(c)}))' /tmp/avant-coupure.json /tmp/cible.json /tmp/ancre.json
if VAULT_AUTORISER_MIGRATION=1 VAULT_TEST_COUPURE=1 run_migration > /tmp/refus.log 2>&1; then exit 1; fi
test -s /app/var/.vault-intention-multibases.json
cmp /tmp/avant-coupure.json /app/var/.vault-inventaire.json
cache=$(psql -X -A -t -h /run/postgresql -U vault -d vault_cache -c "SELECT (to_regclass('public.vault_test_coupure_cache') IS NOT NULL)::int")
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_coupure_queue') IS NOT NULL)::int")
[ "$cache|$queue" = '1|0' ]
sh /opt/vault/postgresql.sh arreter
sh /opt/vault/postgresql.sh demarrer
VAULT_AUTORISER_MIGRATION=1 run_migration > /tmp/reprise.log 2>&1
test ! -e /app/var/.vault-intention-multibases.json
cmp /tmp/cible.json /app/var/.vault-inventaire.json
queue=$(psql -X -A -t -h /run/postgresql -U vault -d vault_queue -c "SELECT (to_regclass('public.vault_test_coupure_queue') IS NOT NULL)::int")
[ "$queue" = 1 ]
cmp /tmp/avant.json /app/db/.vault-inventaire.json
echo 'OK'
`;
const resultat = spawnSync(
  "docker",
  ["run", "--rm", "--network", "none", "-i", "--entrypoint", "sh", image, "-s"],
  { input: script, encoding: "utf8", timeout: 300000, maxBuffer: 1024 * 1024 },
);
if (resultat.error || resultat.status !== 0)
  throw new Error(
    `Migration expérimentale échouée : ${resultat.error?.message ?? resultat.stderr}\n${resultat.stdout}`,
  );
if (!resultat.stdout.trim().endsWith("OK")) throw new Error("Constat final absent.");
console.log(
  "Intention conservée après erreur et arrêt forcé du processus ; reprises, marqueur final et idempotence vérifiés.",
);
