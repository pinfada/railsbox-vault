import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  variablesRequisesDuFichier,
  variablesRequisesNonDeclarees,
} from "../../tools/paquet/variables-requises.mjs";
import { examinerLaSource } from "../../tools/paquet/fabriquer-paquet.mjs";

const INITIALISEUR_GENEALOGY_STYLE = [
  "return unless Rails.env.production?",
  'return if ENV["PRECOMPILING_ASSETS"] == "true"',
  "",
  'cle = ENV["MEDICAL_DATA_ENCRYPTION_KEY"]',
  "if cle.to_s.bytesize < 32",
  '  raise "MEDICAL_DATA_ENCRYPTION_KEY doit contenir au moins 32 octets"',
  "end",
  "",
].join("\n");

function avecSourceTemporaire(fichiers, fonction) {
  const dossier = mkdtempSync(join(tmpdir(), "vault-vars-req-"));
  try {
    for (const [relatif, contenu] of Object.entries(fichiers)) {
      const chemin = join(dossier, relatif);
      mkdirSync(dirname(chemin), { recursive: true });
      writeFileSync(chemin, contenu);
    }
    return fonction(dossier);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

function sourceRailsBase(extras = {}) {
  return {
    Gemfile: 'source "https://rubygems.org"\nruby "3.3.12"\ngem "rails"\ngem "pg"\n',
    "Gemfile.lock": "GEM\n  specs:\n    pg (1.5.9)\n    railties (8.0.5)\n",
    "config/database.yml":
      'default: &default\n  adapter: postgresql\nproduction:\n  url: <%= ENV["DATABASE_URL"] %>\n',
    "db/schema.rb": "ActiveRecord::Schema[8.0].define(version: 2026_01_01_000001) do\nend\n",
    ...extras,
  };
}

test("un initialiseur qui exige une clé propre (cas GenealogyApp) est refusé AVANT Docker si absente de vault-app.json", () => {
  const constats = variablesRequisesDuFichier({
    chemin: "config/initializers/validate_encryption_key.rb",
    contenu: INITIALISEUR_GENEALOGY_STYLE,
  });
  assert.equal(constats.length, 1);
  assert.equal(constats[0].code, "variable-requise-non-declaree");
  assert.equal(constats[0].variable, "MEDICAL_DATA_ENCRYPTION_KEY");
  assert.equal(constats[0].ligne, 4);
  assert.match(constats[0].changer, /vault-app\.json/);
  assert.match(constats[0].changer, /"nom": "MEDICAL_DATA_ENCRYPTION_KEY", "mode": "genere"/);
  assert.match(constats[0].changer, /"mode": "fourni"/);
  assert.match(constats[0].changer, /db:prepare/);
});

test("ENV.fetch sans valeur par défaut ni bloc (avec ou sans parenthèses) dans config/ est refusé s'il n'est pas déclaré", () => {
  const avec = variablesRequisesDuFichier({
    chemin: "config/application.rb",
    contenu: 'config.x.cle = ENV.fetch("APP_SIGNING_SECRET")\n',
  });
  assert.deepEqual(
    avec.map((c) => c.variable),
    ["APP_SIGNING_SECRET"],
  );
  const sans = variablesRequisesDuFichier({
    chemin: "config/environments/production.rb",
    contenu: 'config.x.cle = ENV.fetch "APP_SIGNING_SECRET"\n',
  });
  assert.deepEqual(
    sans.map((c) => c.variable),
    ["APP_SIGNING_SECRET"],
  );
});

test("les lectures facultatives, fichiers hors démarrage, chaînes contenant raise, gardes return/next et affectations ||= ne créent aucun faux positif", () => {
  const casPermis = [
    ["config/application.rb", 'config.x.threads = ENV.fetch("RAILS_MAX_THREADS", 5)\n'],
    ["config/application.rb", 'config.x.mode = ENV.fetch("APP_MODE", "standard")\n'],
    ["config/application.rb", 'config.x.mode = ENV.fetch("APP_MODE") { "standard" }\n'],
    ["config/application.rb", 'config.x.mode = ENV.fetch("APP_MODE") || "standard"\n'],
    ["config/initializers/optionnel.rb", 'config.x.flag = ENV["OPTIONAL_FEATURE_FLAG"]\n'],
    [
      "config/initializers/db.rb",
      'url = ENV.fetch("DATABASE_URL")\nskb = ENV.fetch("SECRET_KEY_BASE")\nv = ENV.fetch("VAULT_CUSTOM_FLAG")\n',
    ],
    ["config/environments/development.rb", 'ENV.fetch("DEV_ONLY_TOKEN")\n'],
    ["config/environments/test.rb", 'ENV.fetch("TEST_ONLY_TOKEN")\n'],
    ["config/environments/staging.rb", 'ENV.fetch("STAGING_ONLY_TOKEN")\n'],
    ["config/deploy.rb", 'set :host, ENV.fetch("DEPLOY_HOST")\n'],
    ["config/deploy/production.rb", 'server ENV.fetch("DEPLOY_SERVER")\n'],
    ["config/schedule.rb", 'env :MAILTO, ENV.fetch("CRON_MAILTO")\n'],
    ["config/initializers/commentaire.rb", '# ENV.fetch("COMMENTED_OUT_SECRET")\n'],
    ["config/initializers/commentaire_fin.rb", 'x = 1 # ENV.fetch("TRAILING_COMMENT_SECRET")\n'],
    [
      "config/initializers/sentry.rb",
      'return unless ENV["SENTRY_DSN"]\nraise "bad dsn" if ENV["SENTRY_DSN_INVALID"] == "1"\n',
    ],
    [
      "config/initializers/chaine_raise.rb",
      'msg = "we raise prices"\nflag = ENV["PRICING_FLAG"]\n',
    ],
    [
      "config/initializers/region_repli.rb",
      'ENV["APP_REGION"] ||= "eu"\nraise "impossible" if false\n',
    ],
    [
      "config/initializers/loin_du_raise.rb",
      [
        'if ENV["BETA_FEATURE"].present?',
        "  Rails.configuration.x.beta = true",
        "end",
        "a = 1",
        "b = 2",
        'raise "autre erreur" if a == 99',
      ].join("\n"),
    ],
  ];
  for (const [chemin, contenu] of casPermis) {
    const trouves = variablesRequisesDuFichier({ chemin, contenu });
    // Pour sentry.rb, seul SENTRY_DSN doit être ignoré (SENTRY_DSN_INVALID est proche du raise).
    if (chemin === "config/initializers/sentry.rb") {
      assert.deepEqual(
        trouves.map((c) => c.variable),
        ["SENTRY_DSN_INVALID"],
      );
      continue;
    }
    assert.deepEqual(trouves, [], `faux positif sur ${chemin}`);
  }
});

test("une variable requise réservée (ex. RAILS_MASTER_KEY) explique qu'elle ne peut pas être déclarée", () => {
  const constats = variablesRequisesDuFichier({
    chemin: "config/application.rb",
    contenu: 'key = ENV.fetch("RAILS_MASTER_KEY")\n',
  });
  assert.equal(constats.length, 1);
  assert.equal(constats[0].variable, "RAILS_MASTER_KEY");
  assert.match(constats[0].changer, /réservée/);
  assert.doesNotMatch(constats[0].changer, /"nom": "RAILS_MASTER_KEY"/);
});

test("déclarer la variable dans vault-app.json lève le refus ; sans déclaration, le rapport en une passe regroupe tout", () => {
  avecSourceTemporaire(
    sourceRailsBase({
      "config/initializers/validate_encryption_key.rb": INITIALISEUR_GENEALOGY_STYLE,
      "db/seeds/demo.rb": 'User.create!(password: "demo1234")\n',
    }),
    (source) => {
      assert.throws(
        () =>
          examinerLaSource(source, {
            id: "genealogie",
            version: "1.0.0",
            autoriserParametres: true,
          }),
        (erreur) => {
          const codes = erreur.anomalies.map((a) => a.code);
          assert.ok(codes.includes("secret-dans-le-contenu"), "le mot de passe seed est rapporté");
          assert.ok(
            codes.includes("variable-requise-non-declaree"),
            "la variable requise est rapportée dans la MÊME passe",
          );
          assert.match(erreur.message, /MEDICAL_DATA_ENCRYPTION_KEY/);
          assert.match(erreur.message, /vault-app\.json/);
          return true;
        },
      );
    },
  );

  avecSourceTemporaire(
    sourceRailsBase({
      "config/initializers/validate_encryption_key.rb": INITIALISEUR_GENEALOGY_STYLE,
      "vault-app.json": JSON.stringify({
        application: { id: "genealogie", version: "1.0.0" },
        parametres: [{ nom: "MEDICAL_DATA_ENCRYPTION_KEY", mode: "genere" }],
      }),
    }),
    (source) => {
      const resultat = examinerLaSource(source, { autoriserParametres: true });
      assert.equal(resultat.id, "genealogie");
      assert.equal(resultat.base, "postgresql");
      assert.deepEqual(resultat.parametres, [
        { nom: "MEDICAL_DATA_ENCRYPTION_KEY", mode: "genere" },
      ]);
    },
  );
});

test("CAS NÉGATIF SÉCURITÉ : déclarer une variable dans vault-app.json n'assouplit JAMAIS le refus d'un secret écrit en dur", () => {
  avecSourceTemporaire(
    sourceRailsBase({
      "config/initializers/validate_encryption_key.rb": [
        'ENV["MEDICAL_DATA_ENCRYPTION_KEY"] ||= "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"',
        'raise "manque" if ENV["MEDICAL_DATA_ENCRYPTION_KEY"].blank?',
        "",
      ].join("\n"),
      "vault-app.json": JSON.stringify({
        application: { id: "genealogie", version: "1.0.0" },
        parametres: [{ nom: "MEDICAL_DATA_ENCRYPTION_KEY", mode: "genere" }],
      }),
    }),
    (source) => {
      assert.throws(
        () => examinerLaSource(source, { autoriserParametres: true }),
        (erreur) => {
          assert.deepEqual(
            erreur.anomalies.map((a) => a.code),
            ["secret-dans-le-contenu"],
          );
          return true;
        },
      );
    },
  );
});

test("variablesRequisesNonDeclarees déduplique une même variable exigée dans deux fichiers", () => {
  const fichiers = ["config/application.rb", "config/initializers/validate_encryption_key.rb"];
  const contenus = {
    "config/application.rb": 'ENV.fetch("MEDICAL_DATA_ENCRYPTION_KEY")\n',
    "config/initializers/validate_encryption_key.rb": INITIALISEUR_GENEALOGY_STYLE,
  };
  const constats = variablesRequisesNonDeclarees({
    fichiers,
    lire: (relatif) => contenus[relatif],
  });
  assert.equal(constats.length, 1);
  assert.equal(constats[0].variable, "MEDICAL_DATA_ENCRYPTION_KEY");
});
