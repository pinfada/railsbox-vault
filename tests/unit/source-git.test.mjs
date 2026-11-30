import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { adresseDuDepot, clonerLeDepot, versionDuDepot } from "../../tools/paquet/source-git.mjs";
import { estUneVersion } from "../../src/coquille/dephasage.mjs";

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
    "file:///tmp/application",
    "https://user:secret@example.com/a",
    "https://example.com/a?x=y",
    "ssh://git:secret@example.com/a",
    "--upload-pack=x",
  ]) {
    assert.throws(() => adresseDuDepot(url));
  }
  assert.throws(() => adresseDuDepot("https://example.com/bad%xx"), /encodage incorrect/);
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
