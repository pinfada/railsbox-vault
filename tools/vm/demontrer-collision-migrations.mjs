// Expérience destructive LIMITÉE à un conteneur Docker jetable, sans montage ni réseau.
// Deux connexions qui partagent une base peuvent partager aussi schema_migrations.
import { spawnSync } from "node:child_process";

const image = process.argv[2];
if (!image)
  throw new Error(
    "Indiquer l'image de test Rails contenant PostgreSQL et les schémas cache/queue.",
  );
const script = `set -eu
cd /app
test -f db/cache_schema.rb && test -f db/queue_schema.rb
export RAILS_ENV=production RACK_ENV=production BUNDLE_GEMFILE=/app/Gemfile BUNDLE_PATH=/app/vendor/bundle
export SECRET_KEY_BASE_DUMMY=1 RUBYOPT=-r/opt/vault/durabilite-rails.rb
sh /opt/vault/postgresql.sh preparer
DATABASE_URL="$(sh /opt/vault/postgresql.sh url)"
export DATABASE_URL
bundle exec ruby bin/rails db:prepare > /tmp/preuve.log 2>&1
DISABLE_DATABASE_ENVIRONMENT_CHECK=1 bundle exec ruby bin/rails db:schema:load:cache db:schema:load:queue >> /tmp/preuve.log 2>&1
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
psql -X -A -t -d "$DATABASE_URL" -c "SELECT (to_regclass('public.vault_test_cache') IS NOT NULL)::int, (to_regclass('public.vault_test_queue') IS NOT NULL)::int"
`;
const resultat = spawnSync(
  "docker",
  ["run", "--rm", "--network", "none", "-i", "--entrypoint", "sh", image, "-s"],
  { input: script, encoding: "utf8", timeout: 240000, maxBuffer: 1024 * 1024 },
);
if (resultat.error || resultat.status !== 0) {
  throw new Error(`L'expérience n'a pas abouti : ${resultat.error?.message ?? resultat.stderr}`);
}
const lignes = resultat.stdout.trim().split(/\r?\n/);
const resultatSql = lignes.at(-1);
if (resultatSql !== "1|0") throw new Error(`Résultat différent de l'hypothèse : ${resultatSql}`);
console.log(
  "Les deux migrations portent la même version : la première table existe, la seconde a été ignorée (1|0).",
);
