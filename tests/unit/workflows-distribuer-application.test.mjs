import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { WORKFLOW_APPLICATION_TIERCE } from "../../src/coquille/identite-editeur.mjs";

const lire = (chemin) => readFile(new URL(`../../${chemin}`, import.meta.url), "utf8");
const [distribuer, essai, developpement] = await Promise.all([
  lire(".github/workflows/distribuer-application.yml"),
  lire(".github/workflows/essai-distribution.yml"),
  lire("docs/development.md"),
]);

function jobs(workflow) {
  const [, blocJobs] = workflow.split("\njobs:\n");
  return Object.fromEntries(
    [...blocJobs.matchAll(/^ {2}([\w-]+):\n((?:(?: {4}[^\n]*|)\n)+)/gmu)].map(([, nom, bloc]) => [
      nom,
      bloc,
    ]),
  );
}

function permissions(job) {
  return job
    .match(/^ {4}permissions:\n((?: {6}[^\n]+\n)+)/mu)?.[1]
    .trim()
    .split(/\n {6}/u);
}

test("les quatre jobs déclarent leurs seules permissions et épinglent les runners", () => {
  assert.match(distribuer, /^permissions: \{\}$/mu);
  assert.match(essai, /^permissions: \{\}$/mu);

  const fabrication = jobs(distribuer);
  const appelant = jobs(essai);
  assert.deepEqual(Object.keys(fabrication), ["fabrication"]);
  assert.deepEqual(Object.keys(appelant), ["demo", "signature", "publication"]);
  assert.deepEqual(permissions(fabrication.fabrication), ["contents: read"]);
  assert.deepEqual(permissions(appelant.demo), ["contents: read"]);
  assert.deepEqual(permissions(appelant.signature), [
    "contents: read",
    "attestations: write",
    "id-token: write",
  ]);
  assert.deepEqual(permissions(appelant.publication), ["pages: write", "id-token: write"]);
  for (const job of [fabrication.fabrication, appelant.signature, appelant.publication]) {
    assert.match(job, /^ {4}runs-on: ubuntu-24\.04$/mu);
  }
  assert.match(appelant.signature, /^ {10}package-manager-cache: false$/mu);
  assert.doesNotMatch(appelant.signature, /^ +cache:|\bnpm (?:ci|install)\b/mu);
});

test("les étapes shell des deux workflows passent les expressions Actions par env", () => {
  for (const workflow of [distribuer, essai]) {
    const blocs = [...workflow.matchAll(/^(?: {8}| {6}- )run:[^\n]*\n(?: {10}[^\n]*\n|\n)*/gmu)];
    assert.ok(blocs.length > 0);
    for (const [bloc] of blocs) assert.doesNotMatch(bloc, /\$\{\{/u);
  }
});

test("les deux workflows épinglent les actions et l’essai appelle la fabrication locale", () => {
  for (const workflow of [distribuer, essai]) {
    const actions = [...workflow.matchAll(/^ +(?:- )?uses: (?!\.\/)([^\n]+)$/gmu)];
    assert.ok(actions.length > 0);
    for (const [, action] of actions) {
      assert.match(action, /^[^@]+@[a-f0-9]{40} # v\d+(?:\.\d+){0,2}$/u);
    }
  }
  assert.match(essai, /^ {4}uses: \.\/\.github\/workflows\/distribuer-application\.yml$/mu);
});

test("la fabrication distingue l’outillage et la source du dépôt appelant", () => {
  assert.match(distribuer, /^ {10}repository: \$\{\{ job\.workflow_repository \}\}$/mu);
  assert.match(distribuer, /^ {10}ref: \$\{\{ job\.workflow_sha \}\}$/mu);
  assert.match(distribuer, /path: outillage\n {10}fetch-depth: 0/u);
  assert.match(distribuer, /if: inputs\.source != ''[\s\S]*?path: application/u);
  assert.match(distribuer, /if: inputs\.git_url != ''[\s\S]*?fetch --depth 1/u);
  assert.equal([...distribuer.matchAll(/uses: actions\/checkout@/gu)].length, 2);
  assert.equal([...distribuer.matchAll(/persist-credentials: false/gu)].length, 2);
});

test("le manifeste, l’instantané et le publieur de main alimentent le même artefact", () => {
  assert.match(
    distribuer,
    /image:manifest -- --prefixe \/artifacts\/reference-image\/ --tag "\$TAG" \\\n +--latest artifacts\/latest\.json[\s\S]*?fabriquer-l-instantane\.mjs[\s\S]*?preparerDistribution\(\{/u,
  );
  assert.match(distribuer, /depot: process\.env\.GITHUB_REPOSITORY/u);
  assert.match(distribuer, /path: outillage\/site-distribution\//u);
  assert.match(essai, /name: distribution-demo\n {10}path: site-distribution/u);
});

test("seul le workflow de l’éditeur sur étiquette atteste, vérifie puis remet l’arbre à Pages", () => {
  const { demo, signature, publication } = jobs(essai);
  assert.ok(
    demo.includes(`github.workflow_ref == format('{0}/${WORKFLOW_APPLICATION_TIERCE}@{1}'`),
  );
  assert.match(demo, /github\.repository != 'pinfada\/railsbox-vault'/u);
  assert.match(signature, /^ {4}if: github\.ref_type == 'tag'\n {4}needs: demo$/mu);
  assert.match(signature, /subject-path: site-distribution\/artifacts\/application\.json/u);
  assert.match(
    signature,
    /cp -- "\$BUNDLE" site-distribution\/artifacts\/application\.json\.sigstore\.json\n +node tools\/publier-distribution-signee\.mjs verifier\n\n +- uses: actions\/upload-pages-artifact@/u,
  );
  assert.doesNotMatch(signature, /continue-on-error|actions\/deploy-pages@/u);
  assert.match(publication, /^ {4}needs: \[demo, signature\]$/mu);
  assert.match(publication, /actions\/deploy-pages@[^\n]+\n[\s\S]*?GITHUB_STEP_SUMMARY/u);
});

test("les deux résumés et la documentation exposent « Ouvrir dans un coffre »", () => {
  assert.ok(distribuer.includes("url.hash = `ouvrir=github.com/${process.env.GITHUB_REPOSITORY}`"));
  assert.match(distribuer, /value: \$\{\{ jobs\.fabrication\.outputs\.lien \}\}/u);
  assert.match(essai, /LIEN: \$\{\{ needs\.demo\.outputs\.lien \}\}/u);
  for (const workflow of [distribuer, essai]) {
    assert.match(workflow, /\[Ouvrir dans un coffre\].*GITHUB_STEP_SUMMARY/u);
  }
  assert.match(
    developpement,
    /\[Ouvrir dans un coffre\]\(https:\/\/[^\n]+#ouvrir=github\.com\/owner\/repo\)/u,
  );
});

test("la validation des entrées borne l’id, la source, git fetch et précède GITHUB_ENV", () => {
  const { fabrication } = jobs(distribuer);
  assert.match(fabrication, /APP_SOURCE" != \/\*/u);
  assert.match(
    fabrication,
    /-n "\$APP_SOURCE" && "\$APP_SOURCE" != \/\* && -z "\$APP_GIT_URL" && -z "\$APP_GIT_REF"/u,
  );
  assert.match(fabrication, /-z "\$APP_SOURCE" && -n "\$APP_GIT_URL" && -n "\$APP_GIT_REF"/u);
  const idxPointeur = fabrication.indexOf("pointeurLatest(version, tag)");
  const idxLimite = fabrication.indexOf("pireNom.length > 64");
  const idxGithubEnv = fabrication.indexOf('>> "$GITHUB_ENV"');
  assert.ok(idxPointeur > 0 && idxLimite > idxPointeur && idxGithubEnv > idxLimite);
  assert.match(fabrication, /fetch --depth 1 -- origin "\$APP_GIT_REF"/u);
  assert.match(
    fabrication,
    /SOURCE="\$\(realpath -e -- "\$DOSSIER_APP\/\$\{APP_SOURCE:-\.\}"\)"[\s\S]*?"\$SOURCE" != "\$DOSSIER_APP" && "\$SOURCE" != "\$DOSSIER_APP\/"\*/u,
  );
});
