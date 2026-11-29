import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { adresseDuDepot, clonerLeDepot, versionDuDepot } from "../../tools/paquet/source-git.mjs";
import {
  importerDepuisGit,
  verifierDocker,
  verifierLesAssets,
  verifierLesConnexionsPostgresql,
  verifierLesConnexionsSqlite,
} from "../../tools/paquet/importer-git.mjs";
import { estUneVersion } from "../../src/coquille/dephasage.mjs";
import {
  referencesDeSecrets,
  variablesSansDefaut,
} from "../../tools/paquet/variables-sensibles.mjs";
import {
  connexionsDeProduction,
  connexionsPartagentDatabaseUrl,
} from "../../tools/paquet/base-de-donnees.mjs";

test("une sortie de distribution déjà occupée est refusée avant le clonage", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-sortie-occupee-"));
  const precedent = process.env.VAULT_PAQUET_SORTIE;
  try {
    mkdirSync(join(dossier, "runtime"));
    writeFileSync(join(dossier, "runtime", "existant"), "intact");
    process.env.VAULT_PAQUET_SORTIE = dossier;
    await assert.rejects(
      importerDepuisGit("adresse-invalide", {
        experimentalMultibases: true,
        assemblerDistribution: true,
      }),
      /existe déjà/,
    );
    assert.equal(readFileSync(join(dossier, "runtime", "existant"), "utf8"), "intact");
  } finally {
    if (precedent === undefined) delete process.env.VAULT_PAQUET_SORTIE;
    else process.env.VAULT_PAQUET_SORTIE = precedent;
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("l'identité provient du nom du dépôt et du tag atteignable", () => {
  assert.equal(adresseDuDepot("https://github.com/example/My_App.git").id, "my-app");
  assert.equal(adresseDuDepot("git@github.com:example/My_App.git").id, "my-app");
  assert.equal(adresseDuDepot("ssh://git@github.com/example/My_App.git").id, "my-app");
  assert.equal(adresseDuDepot("git@github.com:example/100%free.git").id, "100-free");
  assert.equal(versionDuDepot("v1.2.3", "a".repeat(40)), "1.2.3");
  assert.equal(versionDuDepot(null, "a".repeat(40)), "0.0.0-git.aaaaaaaaaaaa");
  assert.equal(
    versionDuDepot("release/alpha", "a".repeat(40)),
    "0.0.0-tag.release-alpha.aaaaaaaaaaaa",
  );
  for (const [tag, commit] of [
    [null, "0".repeat(40)],
    ["v01.2.3", "0".repeat(40)],
    ["001", "0".repeat(40)],
    ["v1.2.3-01", "0".repeat(40)],
    ["v1.2.3-rc..1", "a".repeat(40)],
    [`v1.2.3-${"a".repeat(200)}`, "a".repeat(40)],
  ]) {
    const version = versionDuDepot(tag, commit);
    assert.equal(estUneVersion(version), true);
    assert.ok(version.length <= 80);
  }
});

test("refuse les adresses locales, les identifiants et les options dans l'URL", () => {
  for (const url of [
    "file:///tmp/a",
    "https://user:secret@example.com/a",
    "https://example.com/a?x=y",
    "ssh://git:secret@example.com/a",
    "--upload-pack=x",
  ]) {
    assert.throws(() => adresseDuDepot(url));
  }
  assert.throws(() => adresseDuDepot("https://example.com/bad%xx"), /encodage incorrect/);
});

test("les prérequis Docker manquants sont expliqués avant la construction", () => {
  assert.throws(
    () => verifierDocker(() => ({ error: { code: "ENOENT" } })),
    /Installez Docker Desktop/,
  );
  assert.throws(() => verifierDocker(() => ({ status: 1 })), /Démarrez Docker Desktop/);
  assert.throws(() => verifierDocker(() => ({ error: { code: "ETIMEDOUT" } })), /ne répond pas/);
  assert.throws(
    () => verifierDocker(() => ({ status: 0, stdout: "windows\n" })),
    /conteneurs Linux/,
  );
  assert.throws(
    () => verifierDocker(() => ({ status: 0, stdout: "inconnu\n" })),
    /Impossible de déterminer/,
  );
  assert.doesNotThrow(() => verifierDocker(() => ({ status: 0, stdout: "linux\n" })));
});

test("un Git introuvable indique comment poursuivre", () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-test-sans-git-"));
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([nom]) => nom.toUpperCase() !== "PATH"),
    );
    env.PATH = dossier;
    const resultat = spawnSync(
      process.execPath,
      ["tools/paquet/importer-git.mjs", "https://example.invalid/app.git"],
      { env, encoding: "utf8" },
    );
    assert.notEqual(resultat.status, 0);
    assert.match(resultat.stderr, /Installez Git/);
  } finally {
    rmdirSync(dossier);
  }
});

test("un serveur SSH inaccessible produit une explication et ne demande pas de saisie", async () => {
  const serveur = createServer((socket) => socket.destroy());
  serveur.listen(0, "127.0.0.1");
  await once(serveur, "listening");
  const dossier = mkdtempSync(join(tmpdir(), "vault-test-ssh-"));
  try {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(dossier, "gitconfig") };
    delete env.GIT_SSH_COMMAND;
    delete env.GIT_SSH;
    const enfant = spawn(
      process.execPath,
      ["tools/paquet/importer-git.mjs", `ssh://git@127.0.0.1:${serveur.address().port}/app.git`],
      { env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let erreur = "";
    enfant.stderr.setEncoding("utf8");
    enfant.stderr.on("data", (texte) => (erreur += texte));
    const [code] = await once(enfant, "close");
    assert.notEqual(code, 0);
    assert.match(erreur, /agent SSH/);
    assert.match(erreur, /demandes interactives/);
  } finally {
    await new Promise((resoudre) => serveur.close(resoudre));
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("les assets nécessitant Node sont refusés avant la construction", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-test-assets-"));
  try {
    assert.throws(() => verifierLesAssets(source), /Gemfile.lock/);
    for (const pipeline of [
      "jsbundling-rails",
      "cssbundling-rails",
      "webpacker",
      "shakapacker",
      "vite_rails",
      "vite_ruby",
    ]) {
      writeFileSync(join(source, "Gemfile.lock"), `GEM\n  specs:\n    ${pipeline} (1.3.0)\n`);
      assert.throws(() => verifierLesAssets(source), new RegExp(`${pipeline}.*Node`));
    }
    writeFileSync(join(source, "Gemfile.lock"), "GEM\n  specs:\n    propshaft (1.0.0)\n");
    assert.deepEqual(verifierLesAssets(source), []);
    writeFileSync(join(source, "Gemfile.lock"), "GEM\n    image_processing (1.14.0)\n");
    assert.match(verifierLesAssets(source)[0], /miniatures.*publication/i);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("signale les références littérales aux secrets sans afficher de valeur", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-test-vars-"));
  try {
    writeFileSync(
      join(source, "application.rb"),
      '# ENV["COMMENTED_TOKEN"]\na = ENV["LOGIN_PASSWORD"]\nb = ENV.fetch("SERVICE_API_KEY", nil)\nc = ENV["SECRET_KEY_BASE"]\n',
    );
    assert.deepEqual(referencesDeSecrets({ source, fichiers: ["application.rb"] }), [
      { nom: "LOGIN_PASSWORD", fichiers: ["application.rb"] },
      { nom: "SERVICE_API_KEY", fichiers: ["application.rb"] },
    ]);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("signale les variables lues sans défaut, y compris quand leur nom ne dit pas secret", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-test-fetch-"));
  try {
    writeFileSync(
      join(source, "config.rb"),
      [
        'ENV.fetch("SERVICE_URL")',
        'ENV.fetch("SERVICE_URL")',
        'ENV.fetch("LOGIN_TOKEN")',
        'ENV.fetch("OPTIONAL", "default")',
        'ENV.fetch("BLOCK_OPTIONAL") { "default" }',
        'ENV.fetch("DO_OPTIONAL") do',
        'ENV.fetch("RAILS_ENV")',
        'ENV.fetch("DATABASE_URL")',
        '# ENV.fetch("COMMENTED")',
      ].join("\n"),
    );
    assert.deepEqual(variablesSansDefaut({ source, fichiers: ["config.rb"], base: "postgresql" }), [
      { nom: "SERVICE_URL", fichiers: ["config.rb"] },
      { nom: "LOGIN_TOKEN", fichiers: ["config.rb"] },
    ]);
    assert.equal(
      variablesSansDefaut({ source, fichiers: ["config.rb"], base: "sqlite3" }).at(-1).nom,
      "DATABASE_URL",
    );
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("identifie les connexions nommées PostgreSQL d'une application Rails", () => {
  const fichier =
    "default: &default\n  adapter: postgresql\nproduction:\n  primary:\n    <<: *default\n  cache:\n    <<: *default\n";
  assert.deepEqual(connexionsDeProduction(fichier), ["primary", "cache"]);
  assert.equal(connexionsPartagentDatabaseUrl(fichier), false);
  const partage =
    'production:\n  primary: &primaire\n    adapter: postgresql\n    url: <%= ENV["DATABASE_URL"] %>\n  cache:\n    <<: *primaire\n';
  assert.equal(connexionsPartagentDatabaseUrl(partage), true);
  assert.equal(
    connexionsPartagentDatabaseUrl(`${partage}    url: <%= ENV["CACHE_DATABASE_URL"] %>\n`),
    false,
  );
  assert.deepEqual(connexionsDeProduction("production:\n  adapter: postgresql\n"), []);
});

test("refuse un schéma secondaire même si les connexions PostgreSQL partagent DATABASE_URL", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-test-schema-secondaire-"));
  try {
    mkdirSync(join(source, "db"));
    writeFileSync(
      join(source, "db", "cache_schema.rb"),
      "ActiveRecord::Schema.define(version: 1) {}\n",
    );
    const database =
      'production:\n  primary: &primaire\n    adapter: postgresql\n    url: <%= ENV["DATABASE_URL"] %>\n  cache:\n    <<: *primaire\n';
    assert.throws(() => verifierLesConnexionsPostgresql(source, database), /cache.*schéma séparé/);
    unlinkSync(join(source, "db", "cache_schema.rb"));
    assert.throws(
      () =>
        verifierLesConnexionsPostgresql(source, `${database}    migrations_paths: custom/cache\n`),
      /cache.*chemin de migrations/,
    );
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("accepte les bases SQLite vierges mais refuse une migration secondaire non suivie", () => {
  const source = mkdtempSync(join(tmpdir(), "vault-test-sqlite-secondaire-"));
  const database =
    "production:\n  primary: &base\n    adapter: sqlite3\n  cache:\n    <<: *base\n    migrations_paths: db/cache_migrate\n";
  try {
    mkdirSync(join(source, "db"));
    assert.doesNotThrow(() => verifierLesConnexionsSqlite(source, database));
    mkdirSync(join(source, "db", "cache_migrate"));
    assert.throws(() => verifierLesConnexionsSqlite(source, database), /SQLite secondaires/);
    const herite =
      "default: &base\n  adapter: sqlite3\n  migrations_paths: db/cache_migrate\nproduction:\n  primary:\n    <<: *base\n  cache:\n    <<: *base\n";
    assert.throws(() => verifierLesConnexionsSqlite(source, herite), /SQLite secondaires/);
    assert.throws(
      () =>
        verifierLesConnexionsSqlite(
          source,
          database.replace("db/cache_migrate", "<%= ENV['PATH'] %>"),
        ),
      /ne peut pas être vérifié/,
    );
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test("clone réellement un dépôt et lit son tag sans laisser le clone temporaire", () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-test-git-"));
  const ancien = process.env.GIT_CONFIG_GLOBAL;
  const ancienneDate = process.env.GIT_COMMITTER_DATE;
  const config = join(dossier, "gitconfig");
  const commande = (args) => {
    const resultat = spawnSync("git", args, { cwd: dossier, encoding: "utf8" });
    assert.equal(resultat.status, 0, resultat.stderr);
    return resultat.stdout.trim();
  };
  try {
    commande(["init", "--quiet"]);
    writeFileSync(join(dossier, "temoin"), "ok");
    commande(["add", "temoin"]);
    commande([
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "test",
    ]);
    commande(["tag", "v1.2.3"]);
    commande([
      "config",
      "--file",
      config,
      `url.${pathToFileURL(dossier).href}.insteadOf`,
      "https://vault-test.invalid/app.git",
    ]);
    process.env.GIT_CONFIG_GLOBAL = config;
    const depot = clonerLeDepot("https://vault-test.invalid/app.git");
    assert.equal(depot.id, "app");
    assert.equal(depot.version, "1.2.3");
    assert.equal(depot.tag, "v1.2.3");
    assert.equal(depot.tagSurCommit, true);
    const chemin = depot.source;
    depot.nettoyer();
    assert.throws(() => readFileSync(join(chemin, "temoin")));
    writeFileSync(join(dossier, "temoin"), "modifié après le tag");
    commande(["add", "temoin"]);
    commande([
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "après le tag",
    ]);
    const suivant = clonerLeDepot("https://vault-test.invalid/app.git");
    try {
      assert.equal(suivant.tagSurCommit, false);
      assert.equal(readFileSync(join(suivant.source, "temoin"), "utf8"), "modifié après le tag");
    } finally {
      suivant.nettoyer();
    }
    // Le tag le plus récent peut être sur une autre lignée que la branche clonée.
    process.env.GIT_COMMITTER_DATE = "2030-01-01T00:00:00Z";
    commande([
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "tag",
      "-a",
      "v9.0.0",
      "-m",
      "tag sur autre lignée",
    ]);
    if (ancienneDate === undefined) delete process.env.GIT_COMMITTER_DATE;
    else process.env.GIT_COMMITTER_DATE = ancienneDate;
    commande(["reset", "--hard", "HEAD~1"]);
    const autre = clonerLeDepot("https://vault-test.invalid/app.git");
    try {
      assert.equal(autre.version, "9.0.0");
      assert.equal(autre.tagSurCommit, false);
      assert.equal(readFileSync(join(autre.source, "temoin"), "utf8"), "ok");
    } finally {
      autre.nettoyer();
    }
    // Même si Git extrait les liens en fichiers ordinaires, l'index conserve leur mode 120000.
    writeFileSync(join(dossier, "cible-lien"), "../hors-du-depot");
    const empreinte = commande(["hash-object", "-w", "cible-lien"]);
    commande(["update-index", "--add", "--cacheinfo", `120000,${empreinte},lien-vers-exterieur`]);
    commande([
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "lien suivi",
    ]);
    commande(["config", "--file", config, "core.symlinks", "false"]);
    assert.throws(
      () => clonerLeDepot("https://vault-test.invalid/app.git"),
      /liens symboliques.*lien-vers-exterieur/,
    );
  } finally {
    if (ancienneDate === undefined) delete process.env.GIT_COMMITTER_DATE;
    else process.env.GIT_COMMITTER_DATE = ancienneDate;
    if (ancien === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = ancien;
    rmSync(dossier, { recursive: true, force: true });
  }
});
