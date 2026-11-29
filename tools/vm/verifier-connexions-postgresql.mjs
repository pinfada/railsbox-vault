// Vérification isolée du prototype, sans montage et sans réseau.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const image = process.argv[2];
if (!image) throw new Error("Indiquer l'image Rails de test.");
const hook = readFileSync(
  new URL("../build-reference-image/guest/connexions-postgresql.rb", import.meta.url),
  "utf8",
);
const script = `${hook}
module ActiveRecord
  class DatabaseConfigurations
    def build_db_config_from_hash(env_name, name, config)
      config
    end
  end
end
config = {}
config[:url] = ENV['TEST_URL'] if ENV['TEST_URL']
resultat = ActiveRecord::DatabaseConfigurations.new.send(:build_db_config_from_hash, 'production', 'cache', config)
puts resultat[:url] || 'inchangé'
`;
const origine = "postgresql://vault@localhost/vault?host=/run/postgresql";
const cas = [
  {
    noms: "cache,queue",
    origine,
    attendu: "postgresql://vault@localhost/vault_cache?host=/run/postgresql",
  },
  { noms: "queue", origine, attendu: "inchangé" },
  { noms: "cache,cache", origine, echec: true },
  { noms: "../cache", origine, echec: true },
  { noms: "primary", origine, echec: true },
  {
    noms: "cache",
    origine: "postgresql://postgres@localhost/vault?host=/run/postgresql",
    echec: true,
  },
  { noms: "cache", origine, testUrl: "postgresql://example.com/ailleurs", echec: true },
];
for (const casCourant of cas) {
  const args = [
    "run",
    "--rm",
    "--network",
    "none",
    "-i",
    "-e",
    `VAULT_BASES_SECONDAIRES=${casCourant.noms}`,
    "-e",
    `DATABASE_URL=${casCourant.origine}`,
  ];
  if (casCourant.testUrl) args.push("-e", `TEST_URL=${casCourant.testUrl}`);
  args.push("--entrypoint", "ruby", image, "-");
  const resultat = spawnSync("docker", args, { input: script, encoding: "utf8", timeout: 30000 });
  if (
    resultat.error ||
    (casCourant.echec
      ? resultat.status === 0
      : resultat.status !== 0 || resultat.stdout.trim() !== casCourant.attendu)
  ) {
    throw new Error(
      `Cas ${casCourant.noms} : ${resultat.error?.message ?? resultat.stderr ?? resultat.stdout}`,
    );
  }
}
console.log(`${cas.length} cas de configuration vérifiés dans des conteneurs jetables.`);
