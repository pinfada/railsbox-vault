import test from "node:test";
import { access } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtemp, mkdir, writeFile, rm, readFile, readdir, cp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { inventaire, verifier } from "../../tools/strategie/image.mjs";
import { synthese, echecsRecents, decouvrirMesures } from "../../tools/strategie/bilan.mjs";
import assert from "node:assert/strict";
import { planifier, qualification, ordonner } from "../../tools/strategie/plan.mjs";

test("les cibles des règles de sélection existent dans le dépôt", async () => {
  const plan = planifier([
    ".github/workflows/reprise.yml",
    "tools/strategie/image.mjs",
    ...["passkey", "reserve", "verrouillage", "volume", "archive", "runtime", "apparence"].map(
      (n) => "src/" + n + ".mjs",
    ),
  ]);
  for (const nom of plan.unitaires) await access("tests/unit/" + nom + ".test.mjs");
  for (const nom of plan.navigateur) await access("tests/browser/" + nom + ".spec.mjs");
});

test("le plan Git couvre ensemble les changements indexés, non indexés et non suivis", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "plan-local-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git("init", "--quiet");
  await mkdir(join(cwd, "docs"));
  await writeFile(join(cwd, "docs/a.md"), "1");
  await writeFile(join(cwd, "docs/b.md"), "1");
  git("add", ".");
  git(
    "-c",
    "user.name=Tests",
    "-c",
    "user.email=tests@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "initial",
  );
  await writeFile(join(cwd, "docs/a.md"), "2");
  git("add", "docs/a.md");
  await writeFile(join(cwd, "docs/b.md"), "2");
  await writeFile(join(cwd, "inconnu"), "3");
  const outil = fileURLToPath(new URL("../../tools/strategie/selection.mjs", import.meta.url));
  execFileSync(process.execPath, [outil, "plan", "--base=HEAD"], {
    cwd,
    env: { ...process.env, GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "" },
  });
  const plan = JSON.parse(await readFile(join(cwd, "reports/strategie/plan.json"), "utf8"));
  assert.deepEqual(plan.fichiers.sort(), ["docs/a.md", "docs/b.md", "inconnu"]);
  assert.ok(plan.complet);
});

test("une mesure corrompue ne masque pas les échecs valides du cache", () => {
  const mesure = { id: "1", environnement: "linux", ok: false, ms: 420, spec: "durabilite" };
  const lignes = decouvrirMesures(["null", JSON.stringify(mesure), '{"id":'].join("\n"));
  assert.deepEqual(lignes, [mesure]);
  assert.deepEqual(echecsRecents(lignes), ["durabilite"]);
});

test("les rapports distinguent les environnements, les échecs suivis de succès et les tests ignorés", () => {
  const l = {
    id: "A",
    spec: "durabilite",
    statut: "passed",
    ok: true,
    ms: 40,
    environnement: "linux",
    sha: "abc",
  };
  const lignes = [
    { ...l, statut: "timedOut", ok: false, ms: 300 },
    l,
    { ...l, environnement: "windows" },
    { ...l, statut: "skipped", ok: false },
  ];
  const stats = synthese(lignes);
  assert.equal(stats.length, 2);
  assert.equal(stats[0].n, 2);
  assert.equal(stats[0].echecs, 1);
  assert.equal(stats[0].intermittent, true);
  assert.equal(stats[0].mediane, 40);
  assert.equal(stats[0].p95, 300);
  assert.deepEqual(echecsRecents(lignes), []);
  assert.deepEqual(echecsRecents(lignes.slice(0, 1)), ["durabilite"]);
});

test("l'image en cache est liée aux entrées, au manifeste et à chaque fichier", async (t) => {
  const racine = await mkdtemp(join(tmpdir(), "strategie-image-"));
  t.after(() => rm(racine, { recursive: true, force: true }));
  await mkdir(join(racine, "artifacts/reference-image"), { recursive: true });
  await mkdir(join(racine, "tools/build-reference-image"), { recursive: true });
  const ecrire = (p, s) => writeFile(join(racine, p), s);
  await ecrire("artifacts/application.json", "{}");
  await ecrire("tools/build-reference-image/manifest.json", "{}");
  await ecrire("artifacts/reference-image/disque", "ABC");
  await ecrire("artifacts/empreintes-ci.json", JSON.stringify(await inventaire(racine, "cle")));
  await verifier(racine, "cle");
  await assert.rejects(verifier(racine, "autre"), /Cache refusé/);
  await ecrire("artifacts/reference-image/disque", "ABD");
  await assert.rejects(verifier(racine, "cle"), /Cache refusé/);
  await ecrire("artifacts/reference-image/disque", "ABC");
  await ecrire("tools/build-reference-image/manifest.json", "null");
  await assert.rejects(verifier(racine, "cle"), /Cache refusé/);
});

test("la qualification conserve neuf relectures et le parcours court reste isolé", async () => {
  const spec = await readFile("tests/e2e/durabilite-du-commit.spec.mjs", "utf8");
  assert.match(spec, /DELAIS_COMPLETS = Object.freeze\(\[0, 0, 0, 5, 5, 5, 30, 30, 30\]\)/);
  assert.match(spec, /court \? \[0\] : DELAIS_COMPLETS/);
  const yml = await readFile(".github/workflows/reprise.yml", "utf8");
  assert.match(yml, /needs.plan.outputs.complet == 'true'/);
  assert.match(yml, /VAULT_E2E_EXIGER: "1"/);
  assert.match(yml, /tests\/e2e\/durabilite-du-commit.spec.mjs/);
  assert.match(yml, /image.mjs verifier/);
});

test("les chemins supprimés imposent la qualification, même pour un test connu", () => {
  const p = "tests/browser/reserve-retrait.spec.mjs";
  assert.equal(planifier([p], [p]).inconnu, true);
});
test("une passkey cible son scénario et le contrôle de dérivation", () => {
  const plan = planifier(["tests/browser/coquille-deverrouillage.spec.mjs"]);
  assert.ok(plan.unitaires.includes("vm-derivation-webauthn-prf"));
  assert.ok(plan.navigateur.includes("coquille-deverrouillage"));
  assert.equal(plan.court, false);
});
test("une suppression, un chemin inconnu ou un diff vide n'autorisent aucune omission silencieuse", () => {
  for (const fichiers of [
    [],
    ["nouveau/outil"],
    ["tests/browser/../../faux.spec.mjs"],
    ["src/module-inconnu.mjs"],
  ]) {
    const p = planifier(fichiers);
    assert.ok(p.inconnu && p.court);
    assert.equal(qualification(p, { action: "synchronize", draft: true }), true);
  }
});
test("les applications de recette et leur rapporteur gardent la qualification sur une PR prête", () => {
  for (const fichier of [
    "tests/fixtures/application-rails-new/public/404.html",
    "tests/fixtures/application-rails-new/app/assets/stylesheets/application.css",
    "tests/fixtures/parametres-applicatifs/public/accueil.html",
    "tests/fixtures/parametres-applicatifs/empreinte.html.erb",
    "tools/strategie/mesures.mjs",
  ]) {
    const plan = planifier([fichier]);
    assert.ok(plan.court, fichier);
    assert.ok(qualification(plan, { action: "ready_for_review", draft: false }), fichier);
    assert.ok(qualification(plan, { action: "synchronize", draft: false }), fichier);
  }
});

test("le risque le plus élevé est conservé sur un diff mixte", () => {
  const p = planifier(["docs/vision.md", "src/vm/volume-chiffre.mjs", "public/accueil.css"]);
  assert.ok(p.court && p.apparence);
  assert.ok(p.navigateur.includes("opfs-volume-v5"));
  assert.equal(qualification(p, { action: "synchronize", draft: true }), false);
  assert.equal(qualification(p, { action: "synchronize", draft: false }), true);
  assert.equal(qualification(p, { action: "ready_for_review", draft: false }), true);
});
test("la recette explicite et la nocturne restent complètes", () => {
  const p = planifier(["docs/testing.md"]);
  assert.equal(qualification(p, { action: "synchronize", recette: true, draft: true }), true);
  assert.equal(qualification(p, { action: "schedule" }), true);
  assert.equal(qualification(p, { action: "workflow_dispatch" }), true);
  assert.equal(qualification(p, { action: "push" }), true);
  assert.equal(qualification(p, { action: "opened", draft: true }), false);
});
test("un scénario défaillant passe devant sans ajouter de test étranger", () => {
  assert.deepEqual(ordonner(["un", "deux", "trois"], ["trois", "inconnu"]), [
    "trois",
    "un",
    "deux",
  ]);
});

test("les parts couvrent exactement les sélections navigateur, petites et larges", async () => {
  const { repartir } = await import("../../tools/strategie/parts.mjs");
  for (const [fichiers, nombre] of [
    [["tests/browser/coquille-deverrouillage.spec.mjs"], 1],
    [
      (await readdir("tests/browser"))
        .filter((f) => f.endsWith(".spec.mjs"))
        .map((f) => "tests/browser/" + f),
      3,
    ],
  ]) {
    const selection = planifier(fichiers).navigateur;
    const parts = repartir(selection);
    assert.equal(parts.length, nombre);
    assert.ok(parts.every((part) => part.length));
    assert.deepEqual(parts.flat().sort(), [...selection].sort());
    assert.equal(new Set(parts.flat()).size, selection.length);
  }
});

test("le bilan commun conserve chaque part sans répéter le cache partagé", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "bilan-parts-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, "tools"), { recursive: true });
  await cp("tools/strategie", join(cwd, "tools/strategie"), { recursive: true });
  const mesure = (id, date, ok) =>
    JSON.stringify({ id, spec: id, date, ok, ms: 1, environnement: "linux" });
  const ancien = mesure("a", "2027-01-01T00:00:00Z", false);
  for (const [part, ligne] of [
    ["1", mesure("a", "2027-01-01T00:00:02Z", true)],
    ["2", mesure("b", "2027-01-01T00:00:01Z", false)],
  ]) {
    await mkdir(join(cwd, "parts", part), { recursive: true });
    await writeFile(join(cwd, "parts", part, "historique.jsonl"), ancien + "\n" + ligne + "\n");
  }
  execFileSync(process.execPath, ["tools/strategie/fusionner-parts.mjs"], { cwd });
  const lignes = (await readFile(join(cwd, "reports/strategie/historique.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.deepEqual(
    lignes.map((l) => l.id),
    ["a", "b", "a"],
  );
  assert.deepEqual(echecsRecents(lignes), ["b"]);
});

test("le bilan lit un artefact à plat ou enfoui, et accepte l'absence d'artefact", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "bilan-dispositions-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, "tools"), { recursive: true });
  await cp("tools/strategie", join(cwd, "tools/strategie"), { recursive: true });
  const lancer = () =>
    execFileSync(process.execPath, ["tools/strategie/fusionner-parts.mjs"], {
      cwd,
      encoding: "utf8",
    });
  for (const chemin of ["historique.jsonl", "part/dossier/historique.jsonl"]) {
    await mkdir(join(cwd, "parts", ...chemin.split("/").slice(0, -1)), { recursive: true });
    const mesure = {
      id: chemin,
      spec: chemin,
      date: "2027-01-01T00:00:00Z",
      ok: false,
      ms: 1,
      environnement: "linux",
    };
    await writeFile(join(cwd, "parts", chemin), JSON.stringify(mesure) + "\n");
    lancer();
    const lignes = (await readFile(join(cwd, "reports/strategie/historique.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.ok(lignes.some((l) => l.id === chemin));
  }
  await rm(join(cwd, "parts"), { recursive: true });
  assert.match(lancer(), /aucun artefact/i);
});
