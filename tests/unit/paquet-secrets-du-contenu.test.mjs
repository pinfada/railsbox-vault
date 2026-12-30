/**
 * Les secrets lus dans le CONTENU des fichiers qui entrent dans un paquet (#342).
 *
 * Provenance : les deux signaux et leurs cas sont repris de `pinfada/railsbox`,
 * `tests/env-secrets.test.mjs` (même propriétaire, licence MIT des deux côtés) :
 *   · le NOM de la clé annonce un secret (`…SECRET…`, `…TOKEN…`, `…PASSWORD…`) ;
 *   · la VALEUR a la forme d'un jeton émis par un service connu, quel que soit le nom.
 * RailsBox les applique au bloc `env:` de `railsbox.yml` ; le coffre les applique aux lignes des
 * fichiers de la source, car le paquet est servi publiquement et se monte hors ligne.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  INDICES_DE_NOM_SECRET,
  indiceDeNomSecret,
  ressembleAUnJeton,
  secretsDuContenu,
} from "../../tools/paquet/secrets-du-contenu.mjs";

const codes = (chemin, contenu, assumesPublics = []) =>
  secretsDuContenu({ chemin, contenu, assumesPublics }).map(({ code }) => code);

test("un nom de clé qui annonce un secret est reconnu, sans égard à la casse", () => {
  for (const nom of [
    "RAILS_MASTER_KEY",
    "secret_key_base",
    "password",
    "github_token",
    "SENDGRID_API_KEY",
    "ssh_private_key",
    "google_credentials",
    "aws_access_key_id",
    "MEDICAL_DATA_ENCRYPTION_KEY",
    "jwt_signing_key",
  ]) {
    assert.notEqual(indiceDeNomSecret(nom), null, `${nom} devrait être reconnu`);
  }
  for (const nom of ["adapter", "database", "host", "public_key", "keyboard", "pool"]) {
    assert.equal(indiceDeNomSecret(nom), null, `${nom} ne devrait pas être reconnu`);
  }
  assert.ok(INDICES_DE_NOM_SECRET.includes("PASSWORD"));
});

test("une valeur à préfixe de jeton connu est reconnue", () => {
  for (const valeur of [
    "ghp_0123456789abcdefghijklmnopqrstuvwxyz",
    "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz",
    "sk_live_0123456789abcdefghij",
    "sk-proj-0123456789abcdefghijklmnopqrstuvwxyz",
    "AKIAIOSFODNN7EXAMPLE",
    "xoxb-fixture-fixture-fixture",
    "glpat-0123456789abcdefghij",
    "AIzaSyA0123456789abcdefghijklmnopqrstuvw",
    "-----BEGIN RSA PRIVATE KEY-----",
  ]) {
    assert.equal(ressembleAUnJeton(valeur), true, `${valeur} devrait être reconnu`);
  }
  for (const valeur of ["http://localhost:8080", "production", "", "skateboard"]) {
    assert.equal(ressembleAUnJeton(valeur), false, `${valeur} ne devrait pas être reconnu`);
  }
});

test("un mot de passe en clair dans config/database.yml est un secret", () => {
  const contenu = "production:\n  adapter: postgresql\n  password: s3cr3t-de-prod\n";
  assert.deepEqual(codes("config/database.yml", contenu), ["secret-dans-le-contenu"]);
});

test("une référence à l'environnement n'est PAS un secret : la valeur n'est pas dans le fichier", () => {
  const contenu =
    "production:\n" +
    '  password: <%= ENV["DATABASE_PASSWORD"] %>\n' +
    "  username: <%= ENV.fetch('DB_USER') %>\n" +
    "  secret_key_base:\n" +
    "  token: ~\n" +
    "  master_key: # posée hors du paquet\n" +
    '  api_key: ""\n';
  assert.deepEqual(codes("config/database.yml", contenu), []);
});

test("un jeton dans db/seeds.rb est un secret, quel que soit son nom", () => {
  const contenu =
    'Integration.create!(nom: "forge", jeton: "ghp_0123456789abcdefghijklmnopqrstuvwxyz")\n';
  assert.deepEqual(codes("db/seeds.rb", contenu), ["secret-dans-le-contenu"]);
});

test("un jeton est refusé PARTOUT, même hors de config/ et de db/", () => {
  const contenu = 'STRIPE = "sk_live_0123456789abcdefghij"\n';
  assert.deepEqual(codes("app/services/paiement.rb", contenu), ["secret-dans-le-contenu"]);
});

test("une clé privée PEM collée dans un fichier est un secret", () => {
  const contenu = "CLE = <<~PEM\n  -----BEGIN OPENSSH PRIVATE KEY-----\n  b3BlbnNzaA==\nPEM\n";
  assert.deepEqual(codes("lib/signature.rb", contenu), ["secret-dans-le-contenu"]);
});

test("le nom seul ne refuse que sous config/ et dans les graines : le code applicatif reste lisible", () => {
  // Un modèle qui manipule un mot de passe n'en contient pas : un refus qui crie partout n'est plus lu.
  const modele =
    "class User < ApplicationRecord\n" +
    "  has_secure_password\n" +
    '  validates :password, length: { minimum: 8 }, if: -> { password != "" }\n' +
    "end\n";
  assert.deepEqual(codes("app/models/user.rb", modele), []);
  const test_ = 'user = User.new(password: "motdepasse-de-test")\n';
  assert.deepEqual(codes("test/models/user_test.rb", test_), []);
});

test("le diagnostic nomme le fichier, la ligne et la clé, sans jamais citer la valeur", () => {
  const [constat] = secretsDuContenu({
    chemin: "config/database.yml",
    contenu: "production:\n  password: s3cr3t-de-prod\n",
  });
  assert.equal(constat.fichier, "config/database.yml");
  assert.equal(constat.ligne, 2);
  assert.equal(constat.cle, "password");
  assert.equal(JSON.stringify(constat).includes("s3cr3t-de-prod"), false);
});

test("une valeur DÉCLARÉE publique passe, et elle seule", () => {
  const contenu =
    'User.create!(email: "demo@example.com", password: "demo1234")\n' +
    'Service.create!(api_key: "vraie-cle-de-service")\n';
  assert.deepEqual(codes("db/seeds.rb", contenu), [
    "secret-dans-le-contenu",
    "secret-dans-le-contenu",
  ]);
  assert.deepEqual(codes("db/seeds.rb", contenu, [{ fichier: "db/seeds.rb", cle: "password" }]), [
    "secret-dans-le-contenu",
  ]);
});

test("la dérogation ne peut être ni globale ni déplacée vers un autre fichier", () => {
  const contenu = '  password: "demo1234"\n';
  for (const derogation of [
    [{ fichier: "*", cle: "password" }],
    [{ fichier: "db/seeds.rb", cle: "*" }],
    [{ fichier: "config/autre.yml", cle: "password" }],
    [{ cle: "password" }],
    ["password"],
  ]) {
    assert.deepEqual(
      codes("db/seeds.rb", contenu, derogation),
      ["secret-dans-le-contenu"],
      `${JSON.stringify(derogation)} ne doit rien couvrir`,
    );
  }
});

test("un jeton n'est jamais couvert par une dérogation de nom", () => {
  const contenu = 'Service.create!(password: "ghp_0123456789abcdefghijklmnopqrstuvwxyz")\n';
  assert.deepEqual(codes("db/seeds.rb", contenu, [{ fichier: "db/seeds.rb", cle: "password" }]), [
    "secret-dans-le-contenu",
  ]);
});

test("un modèle .env.production.example sans vraie valeur passe", () => {
  const contenu = [
    "# Modèle de production",
    "RAILS_ENV=production",
    "DATABASE_URL=postgresql://localhost/genealogy_production",
    "REDIS_URL=redis://localhost:6379/0",
    "SECRET_KEY_BASE=",
    'ENCRYPTION_KEY=""',
    "API_KEY=<votre-cle-api>",
    "STRIPE_SECRET_KEY=your_stripe_key",
    "SIGNING_KEY=${SIGNING_KEY}",
    "MAIL_PASSWORD=CHANGE_ME",
    "",
  ].join("\n");
  assert.deepEqual(codes(".env.production.example", contenu), []);
});

test("CAS NÉGATIFS SÉCURITÉ : un modèle .env.production.example portant un vrai secret est REFUSÉ", () => {
  const casNegatifs = [
    "SECRET_KEY_BASE=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08\n",
    "ENCRYPTION_KEY=une-vraie-cle-de-production-012345\n",
    "export DB_PASSWORD='MonVraiMotDePasse42!'\n",
    "DATABASE_URL=postgresql://admin:VraiMotDePasse99@db.interne/prod\n",
    "REDIS_URL=redis://:MotDePasseRedis42@redis.interne:6379/0\n",
    "STRIPE_KEY=sk_live_0123456789abcdef\n",
    "CUSTOM_VAR=ghp_0123456789abcdefghijklmnopqrstuvwxyz\n",
    "-----BEGIN PRIVATE KEY-----\n",
  ];
  for (const contenu of casNegatifs) {
    const constats = secretsDuContenu({ chemin: ".env.production.example", contenu });
    assert.equal(constats.length, 1, `aurait dû être refusé : ${contenu}`);
    assert.equal(constats[0].code, "secret-dans-le-contenu");
    assert.equal(JSON.stringify(constats).includes("VraiMotDePasse"), false);
    assert.equal(JSON.stringify(constats).includes("sk_live_"), false);
  }
  // Un jeton dans .env.production.example n'est jamais dérogé même si la clé est listée.
  assert.deepEqual(
    codes(".env.production.example", "STRIPE_KEY=sk_live_0123456789abcdef\n", [
      { fichier: ".env.production.example", cle: "STRIPE_KEY" },
    ]),
    ["secret-dans-le-contenu"],
  );
});

test("un initialiseur qui vérifie une longueur sans secret en clair passe", () => {
  const contenu = [
    "return unless Rails.env.production?",
    'key = ENV["ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY"] || ENV["ENCRYPTION_KEY"] || Rails.application.credentials.dig(:active_record_encryption, :primary_key)',
    'salt = ENV.fetch("ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT")',
    'raise "Encryption key must be at least 32 bytes" if key.to_s.bytesize < 32 || salt.to_s.empty?',
    "",
  ].join("\n");
  assert.deepEqual(codes("config/initializers/validate_encryption_key.rb", contenu), []);
});

test("CAS NÉGATIFS SÉCURITÉ : un initialiseur portant un vrai secret (clé Rails alphanumérique, ||= / =, Base64, unpack, %(), 0x, symbole, heredoc) est REFUSÉ", () => {
  const casNegatifs = [
    'ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef"\n',
    'Rails.application.config.secret_token = "une-vraie-cle-en-dur"\n',
    'Rails.application.config.active_record.encryption.primary_key = "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'Rails.application.config.active_record.encryption.deterministic_key = "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'ENV["ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY"] ||= "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'ENV["ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY"] = "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'ENV["SECRET_KEY_BASE"] ||= "repli-secret"\n',
    'ENV.fetch("ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY", "repli-cle-chiffrement")\n',
    'key = "0123456789abcdef0123456789abcdef"\n',
    'key = "0x0123456789abcdef0123456789abcdef"\n',
    'ENC = "dGhpcyBpcyBhIHJlYWwgc2VjcmV0IGtleQ=="\n',
    'ENC = :"dGhpcyBpcyBhIHJlYWwgc2VjcmV0IGtleQ=="\n',
    'Base64.decode64 "dGhpcyBpcyBhIHJlYWwgc2VjcmV0IGtleQ=="\n',
    '"dGhpcyBpcyBhIHJlYWwgc2VjcmV0IGtleQ==".unpack1("m")\n',
    "key = %(EGY8WhulUOXixybod7ZWwMIL68R9o5kC)\n",
    'key = ENV.fetch("ENCRYPTION_KEY", "repli-secret-en-dur")\n',
    'key = ENV.fetch("SECRET_KEY_BASE") { "repli-bloc-secret" }\n',
    'key = ENV["SECRET_KEY_BASE"] || "repli-ou-secret"\n',
    'key = ENV["SKB"] || "0123456789abcdef0123456789abcdef"\n',
    'key = ENV.fetch("SKB", "0123456789abcdef0123456789abcdef")\n',
    'config.secret_key_base = Base64.decode64("OWY4NmQwODE4ODRjN2Q2NTlhMmZlYWEwYzU1YWQwMTU=")\n',
    "key = %w[0123456789abcdef0123456789abcdef].first\n",
    "key = %q(0123456789abcdef0123456789abcdef)\n",
    'key = ["0123456789abcdef0123456789abcdef"].join\n',
    "key = <<~K\n",
    'config.active_record.encryption.key_derivation_salt = "sel-en-dur-interdit"\n',
    'token = "sk_live_0123456789abcdef"\n',
    'pem = "-----BEGIN RSA PRIVATE KEY-----"\n',
  ];
  for (const contenu of casNegatifs) {
    const constats = secretsDuContenu({
      chemin: "config/initializers/validate_encryption_key.rb",
      contenu,
    });
    assert.equal(constats.length, 1, `aurait dû être refusé : ${contenu}`);
    assert.equal(constats[0].code, "secret-dans-le-contenu");
    assert.equal(JSON.stringify(constats).includes("repli-"), false);
  }
});

test("CAS NÉGATIFS SÉCURITÉ : config/application.rb refuse aussi primary_key, deterministic_key, ENCRYPTION...KEY et ||=", () => {
  const casNegatifs = [
    'config.active_record.encryption.primary_key = "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'config.active_record.encryption.deterministic_key = "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'ENV["ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY"] ||= "EGY8WhulUOXixybod7ZWwMIL68R9o5kC"\n',
    'ENV["SECRET_KEY_BASE"] ||= "repli-secret"\n',
    'ENV.fetch("ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY", "repli-cle")\n',
  ];
  for (const contenu of casNegatifs) {
    const constats = secretsDuContenu({ chemin: "config/application.rb", contenu });
    assert.equal(constats.length, 1, `aurait dû être refusé : ${contenu}`);
    assert.equal(constats[0].code, "secret-dans-le-contenu");
  }
});
