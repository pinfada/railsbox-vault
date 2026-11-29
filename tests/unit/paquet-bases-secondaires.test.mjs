/**
 * Les BASES SECONDAIRES que la production déclare, lues à la fabrication (#360, ADR 0057).
 *
 * Le coffre est l'hébergeur : il fournit UNE base durable par application. Les bases `cache`,
 * `queue` et `cable` de Rails 8 ne portent que de l'infrastructure ; le coffre les remplace par
 * ses équivalents locaux (`environnement-vault.rb`), et elles sont repliées sur la primaire. Une
 * réplique (`replica: true`) lit les données de la primaire : elle est repliée aussi.
 *
 * Une base secondaire qui porte de VRAIES données (`analytics`, avec ses migrations) n'est pas
 * repliée en silence : la fabrication la REFUSE, en clair, avant le premier `docker build`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASES_D_INFRASTRUCTURE,
  anomaliesDesBasesSecondaires,
  basesSecondaires,
} from "../../tools/paquet/bases-secondaires.mjs";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lire = (relatif) => readFileSync(join(RACINE, relatif), "utf8");
const codes = (anomalies) => anomalies.map((anomalie) => anomalie.code);

/** La production de `rails new` (Rails 8), telle qu'Upkeep la porte au commit 31019d9. */
const RAILS_8 = [
  "default: &default",
  "  adapter: postgresql",
  "  encoding: unicode",
  "production:",
  "  primary: &primary_production",
  "    <<: *default",
  '    url: <%= ENV["DATABASE_URL"] %>',
  "  cache:",
  "    <<: *primary_production",
  "    migrations_paths: db/cache_migrate",
  "  queue:",
  "    <<: *primary_production",
  "    migrations_paths: db/queue_migrate",
  "  cable:",
  "    <<: *primary_production",
  "    migrations_paths: db/cable_migrate",
  "",
].join("\n");

const AVEC_ANALYTICS = [
  "production:",
  "  primary:",
  "    adapter: postgresql",
  "    database: app",
  "  analytics:",
  "    adapter: postgresql",
  "    database: app_analytics",
  "    migrations_paths: db/analytics_migrate",
  "",
].join("\n");

test("les bases d'infrastructure de Rails sont cache, queue et cable, et rien d'autre", () => {
  assert.deepEqual([...BASES_D_INFRASTRUCTURE], ["cache", "queue", "cable"]);
  assert.ok(Object.isFrozen(BASES_D_INFRASTRUCTURE));
});

test("une production à connexion unique n'a aucune base secondaire", () => {
  for (const chemin of [
    "apps/reference/config/database.yml",
    "apps/rails-new-postgresql/config/database.yml",
  ]) {
    assert.deepEqual(
      basesSecondaires(lire(chemin)),
      { primaire: null, repliees: [], refusees: [] },
      chemin,
    );
    assert.deepEqual(anomaliesDesBasesSecondaires({ databaseYml: lire(chemin) }), [], chemin);
  }
});

test("cache, queue et cable de Rails 8 sont repliées sur la primaire, sans refus", () => {
  assert.deepEqual(basesSecondaires(RAILS_8), {
    primaire: "primary",
    repliees: ["cache", "queue", "cable"],
    refusees: [],
  });
  assert.deepEqual(anomaliesDesBasesSecondaires({ databaseYml: RAILS_8 }), []);
});

test("une base d'infrastructure sans migrations_paths est repliée (forme SQLite de Rails 8)", () => {
  const yml = [
    "production:",
    "  primary:",
    "    adapter: sqlite3",
    "    database: storage/production.sqlite3",
    "  cache:",
    "    adapter: sqlite3",
    "    database: storage/production_cache.sqlite3",
    "",
  ].join("\n");
  assert.deepEqual(basesSecondaires(yml).repliees, ["cache"]);
});

test("une réplique lit les données de la primaire : elle est repliée", () => {
  const yml = [
    "production:",
    "  primary:",
    "    adapter: postgresql",
    "  primary_replica:",
    "    adapter: postgresql",
    "    replica: true",
    "",
  ].join("\n");
  assert.deepEqual(basesSecondaires(yml), {
    primaire: "primary",
    repliees: ["primary_replica"],
    refusees: [],
  });
});

test("une base secondaire qui porte de vraies données est REFUSÉE, pas repliée", () => {
  assert.deepEqual(basesSecondaires(AVEC_ANALYTICS), {
    primaire: "primary",
    repliees: [],
    refusees: ["analytics"],
  });
  const anomalies = anomaliesDesBasesSecondaires({ databaseYml: AVEC_ANALYTICS });
  assert.deepEqual(codes(anomalies), ["base-secondaire-de-donnees"]);
  assert.equal(anomalies[0].fichier, "config/database.yml");
  assert.match(anomalies[0].quoi, /« analytics »/);
});

test("un nom d'infrastructure qui range ses migrations ailleurs porte des données : refusé", () => {
  const yml = [
    "production:",
    "  primary:",
    "    adapter: postgresql",
    "  cache:",
    "    adapter: postgresql",
    "    migrations_paths: db/migrate_metier",
    "",
  ].join("\n");
  assert.deepEqual(basesSecondaires(yml).refusees, ["cache"]);
});

test("la primaire est la base nommée primary, sinon la première, comme Rails la choisit", () => {
  const sansPrimary = [
    "production:",
    "  principale:",
    "    adapter: postgresql",
    "  cache:",
    "    adapter: postgresql",
    "",
  ].join("\n");
  assert.deepEqual(basesSecondaires(sansPrimary), {
    primaire: "principale",
    repliees: ["cache"],
    refusees: [],
  });
  const primaryEnSecond = [
    "production:",
    "  cache:",
    "    adapter: postgresql",
    "  primary:",
    "    adapter: postgresql",
    "",
  ].join("\n");
  assert.equal(basesSecondaires(primaryEnSecond).primaire, "primary");
  assert.deepEqual(basesSecondaires(primaryEnSecond).repliees, ["cache"]);
});

test("chaque base refusée est nommée, une anomalie par base, d'un coup", () => {
  const yml = `${AVEC_ANALYTICS}  archives:\n    adapter: postgresql\n`;
  const anomalies = anomaliesDesBasesSecondaires({ databaseYml: yml });
  assert.equal(anomalies.length, 2);
  assert.match(anomalies[0].quoi, /« analytics »/);
  assert.match(anomalies[1].quoi, /« archives »/);
});

test("le refus dit ce qui bloque, pourquoi et quoi changer, en français clair", () => {
  const [anomalie] = anomaliesDesBasesSecondaires({ databaseYml: AVEC_ANALYTICS });
  for (const champ of ["quoi", "pourquoi", "changer"]) {
    assert.ok(anomalie[champ].length > 40, champ);
  }
  assert.match(anomalie.pourquoi, /une seule base/);
  assert.match(anomalie.changer, /db\/migrate/);
});

test("sans config/database.yml, il n'y a rien à dire ici : base-de-donnees.mjs le refuse déjà", () => {
  assert.deepEqual(anomaliesDesBasesSecondaires({ databaseYml: null }), []);
});

test("la fabrication rapporte le refus des bases secondaires avec les autres gardes", () => {
  const fabrique = lire("tools/paquet/fabriquer-paquet.mjs");
  assert.match(
    fabrique,
    /import \{ anomaliesDesBasesSecondaires \} from "\.\/bases-secondaires\.mjs";/,
  );
  const appel = fabrique.indexOf("anomaliesDesBasesSecondaires({");
  const refus = fabrique.indexOf(
    "if (anomalies.length > 0) throw erreurDeRefus(source, anomalies);",
  );
  assert.ok(appel > 0, "la garde est appelée");
  assert.ok(appel < refus, "avant le refus groupé, donc avant le premier docker build");
});
