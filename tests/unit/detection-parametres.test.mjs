import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { detecterParametres } from "../../tools/paquet/variables-sensibles.mjs";

test("repère des candidats génériques dans le code et ignore les seuls tests", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-parametres-test-"));
  try {
    mkdirSync(join(source, "test"));
    writeFileSync(
      join(source, "app.rb"),
      'ENV["APP_PASSWORD"]\nENV.fetch("SERVICE_URL")\nENV.fetch("OPTION_TOKEN", nil)\nENV["SECRET_KEY_BASE"]\nENV.fetch("RAILS_MASTER_KEY")\n',
    );
    writeFileSync(join(source, "test", "test.rb"), 'ENV["TEST_ONLY_PASSWORD"]\n');
    const candidats = detecterParametres({
      source,
      fichiers: ["app.rb", "test/test.rb"],
      base: "postgresql",
    });
    assert.deepEqual(
      candidats.map(({ nom }) => nom),
      ["APP_PASSWORD", "OPTION_TOKEN", "RAILS_MASTER_KEY", "SERVICE_URL"],
    );
    assert.equal(candidats.find(({ nom }) => nom === "RAILS_MASTER_KEY").prisEnCharge, false);
    assert.deepEqual(candidats.find(({ nom }) => nom === "OPTION_TOKEN").types, ["sensible"]);
    assert.deepEqual(candidats.find(({ nom }) => nom === "SERVICE_URL").types, ["sans-defaut"]);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("écarte seulement le mot de passe PostgreSQL conventionnel remplacé par l'URL locale", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-parametres-test-"));
  try {
    mkdirSync(join(source, "config"));
    const fichier = join(source, "config", "database.yml");
    writeFileSync(fichier, 'production:\n  password: <%= ENV["DB_PASSWORD"] %>\n');
    const entree = { source, fichiers: ["config/database.yml"], base: "postgresql" };
    assert.deepEqual(detecterParametres(entree), []);
    assert.equal(detecterParametres({ ...entree, base: "sqlite3" })[0].nom, "DB_PASSWORD");
    writeFileSync(
      fichier,
      'production:\n  password: <%= ENV["DB_PASSWORD"] %>\n  url: <%= ENV["DB_PASSWORD"] %>\n',
    );
    assert.equal(detecterParametres(entree)[0].nom, "DB_PASSWORD");
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});
