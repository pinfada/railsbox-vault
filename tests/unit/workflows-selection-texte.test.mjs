import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { planifier } from "../../tools/strategie/plan.mjs";
import { TEXTES_CI } from "../../tools/strategie/textes-ci.mjs";

const lire = (nom) =>
  readFile(new URL(`../../.github/workflows/${nom}.yml`, import.meta.url), "utf8");

test("aucun changement de libellé de PR ne déclenche un workflow", async () => {
  const dossier = new URL("../../.github/workflows/", import.meta.url);
  for (const nom of (await readdir(dossier)).filter((nom) => nom.endsWith(".yml"))) {
    const contenu = await readFile(new URL(nom, dossier), "utf8");
    const declencheurs = contenu.match(/^on:\n(?:[ \t][^\n]*\n|\n)*/mu)?.[0] ?? "";
    assert.doesNotMatch(declencheurs, /\b(?:labeled|unlabeled)\b/u, nom);
  }
});

test("la reprise peut encore être lancée manuellement et lit tous les libellés de la PR", async () => {
  const reprise = await lire("reprise");
  assert.match(reprise, /^ {2}workflow_dispatch:/mu);
  assert.match(reprise, /github\.event\.pull_request\.labels\.\*\.name/u);
});

test("les deux récapitulatifs CI reçoivent le verdict du plan sans filtre de chemins", async () => {
  const ci = await lire("ci");
  assert.doesNotMatch(ci, /^\s+paths(?:-ignore)?:/mu);
  assert.match(ci, /^ {2}plan:\n/mu);
  for (const nom of ["Qualité et tests", "Campagnes de mutation"]) {
    assert.match(ci, new RegExp(`^ {4}name: ${nom}\n {4}needs: \\[plan,`, "mu"));
  }
});

test("la liste texte contient uniquement des chemins Markdown de documentation", () => {
  for (const fichier of TEXTES_CI) {
    assert.match(fichier, /^(?:docs\/(?:[\w-]+\/)*|\.github\/|)[\w-]+\.md$/u, fichier);
    assert.equal(planifier([fichier]).texteSeul, true, fichier);
  }
  assert.equal(new Set(TEXTES_CI).size, TEXTES_CI.length);
  assert.equal(planifier(["AGENTS.md"]).texteSeul, true);
  assert.equal(planifier(["AGENTS.md"], ["AGENTS.md"]).texteSeul, false);
  for (const fichier of [
    "README.md",
    "SECURITY.md",
    "docs/testing.md",
    "docs/development.md",
    "docs/format-de-volume-v3.md",
    "docs/parcours/relecture-p2.md",
    "docs/limites-de-cette-version.md",
    "docs/publier-son-application.md",
    "docs/decisions/0049-le-modele-d-etat-de-la-revocation.md",
    "tests/fixtures/application-rails-new/README.md",
    "apps/rails-new-postgresql/README.md",
    "tools/essai-fabrication-depuis-le-coffre/README.md",
    "docs/inconnu.md",
    "docs/inconnu.mjs",
    "src/inconnu.mjs",
  ]) {
    assert.equal(planifier([fichier]).texteSeul, false, fichier);
    assert.equal(planifier(["AGENTS.md", fichier]).texteSeul, false, fichier);
  }
});

test("seuls les événements ordinaires de PR autorisent la suite texte", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "plan-texte-"));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  await writeFile(join(cwd, "AGENTS.md"), "# Texte");
  const outil = fileURLToPath(new URL("../../tools/strategie/selection.mjs", import.meta.url));
  for (const [action, recette, attendu] of [
    ["opened", false, true],
    ["reopened", false, true],
    ["synchronize", false, true],
    ["ready_for_review", false, true],
    ["synchronize", true, false],
    ["push", false, false],
    ["schedule", false, false],
    ["workflow_dispatch", false, false],
  ]) {
    const lancement = spawnSync(process.execPath, [outil, "plan", "AGENTS.md"], {
      cwd,
      env: {
        ...process.env,
        GITHUB_OUTPUT: "",
        GITHUB_STEP_SUMMARY: "",
        VAULT_ACTION: action,
        VAULT_RECETTE: String(recette),
      },
      encoding: "utf8",
    });
    assert.equal(lancement.status, 0, lancement.stderr);
    const plan = JSON.parse(await readFile(join(cwd, "reports/strategie/plan.json"), "utf8"));
    assert.equal(plan.texteSeul, attendu, action);
    assert.equal(plan.complet, !attendu, action);
  }
});

for (const fichier of ["docs/testing.md", "README.md", "docs/decisions/9999-nouvel-adr.md"]) {
  for (const draft of [true, false]) {
    const action = draft ? "synchronize" : "ready_for_review";
    test(`le Markdown hors liste garde la qualification de main (${fichier}, ${action})`, async (t) => {
      const cwd = await mkdtemp(join(tmpdir(), "plan-markdown-"));
      t.after(() => rm(cwd, { force: true, recursive: true }));
      const dossier = fichier.split("/").slice(0, -1).join("/");
      await mkdir(join(cwd, dossier), { recursive: true });
      await writeFile(join(cwd, fichier), "# Texte");
      const outil = fileURLToPath(new URL("../../tools/strategie/selection.mjs", import.meta.url));
      const lancement = spawnSync(process.execPath, [outil, "plan", fichier], {
        cwd,
        env: {
          ...process.env,
          GITHUB_OUTPUT: "",
          GITHUB_STEP_SUMMARY: "",
          VAULT_ACTION: action,
          VAULT_BROUILLON: String(draft),
          VAULT_RECETTE: "false",
        },
        encoding: "utf8",
      });
      assert.equal(lancement.status, 0, lancement.stderr);
      const plan = JSON.parse(await readFile(join(cwd, "reports/strategie/plan.json"), "utf8"));
      assert.deepEqual(
        {
          texteSeul: plan.texteSeul,
          court: plan.court,
          complet: plan.complet,
          inconnus: plan.inconnus,
        },
        { texteSeul: false, court: false, complet: false, inconnus: [] },
      );
    });
  }
}

test("le vérificateur de liens locaux refuse une destination absente", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "liens-texte-"));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  await mkdir(join(cwd, "reports/strategie"), { recursive: true });
  await writeFile(
    join(cwd, "reports/strategie/plan.json"),
    JSON.stringify({ texteSeul: true, fichiers: ["AGENTS.md"] }),
  );
  await writeFile(
    join(cwd, "AGENTS.md"),
    "[Valide](#titre)\n\n[Référence][lien]\n\n[lien]: absent.md#titre\n",
  );
  const outil = fileURLToPath(new URL("../../tools/strategie/liens-ci.mjs", import.meta.url));
  const executer = () => spawnSync(process.execPath, [outil], { cwd, encoding: "utf8" });
  const rouge = executer();
  assert.equal(rouge.status, 1);
  assert.match(rouge.stderr, /destination locale introuvable : absent\.md#titre/u);
  await writeFile(join(cwd, "absent.md"), "# Titre\n");
  assert.equal(executer().status, 0);
});

for (const [controle, travaux] of [
  ["qualite", ["check-navigateur", "check-parcours", "couverture", "courses", "audits"]],
  ["mutations", ["mutations-lot"]],
]) {
  test(`le récapitulatif ${controle} refuse une absence de preuve sur la voie texte`, async (t) => {
    const dossier = await mkdtemp(join(tmpdir(), "verdict-texte-"));
    t.after(() => rm(dossier, { force: true, recursive: true }));
    const resume = join(dossier, "resume.md");
    const outil = fileURLToPath(new URL("../../tools/strategie/verdict-ci.mjs", import.meta.url));
    const resultats = {
      plan: { result: "success", outputs: { texte_seul: "true" } },
      texte: { result: "success" },
      ...Object.fromEntries(travaux.map((nom) => [nom, { result: "skipped" }])),
    };
    const executer = (surcharges) =>
      spawnSync(process.execPath, [outil, controle], {
        env: {
          ...process.env,
          VAULT_RESULTATS_CI: JSON.stringify({ ...resultats, ...surcharges }),
          GITHUB_STEP_SUMMARY: resume,
        },
        encoding: "utf8",
      });
    assert.equal(executer({}).status, 0);
    for (const result of ["skipped", "cancelled", "failure", undefined]) {
      assert.equal(executer({ texte: { result } }).status, 1);
      const texte = await readFile(resume, "utf8");
      assert.ok(texte.includes(`- \`texte\` : ${result ?? "absent"} (attendu : success).`));
    }
    assert.equal(executer({ plan: { result: "cancelled" } }).status, 1);
    assert.equal(executer({ plan: { result: "skipped" } }).status, 1);
    assert.equal(executer({ plan: { result: "success" } }).status, 1);
    assert.equal(executer({ [travaux[0]]: { result: "cancelled" } }).status, 1);
  });
}
