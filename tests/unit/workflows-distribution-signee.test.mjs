import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  IDENTITE_REFERENCE,
  WORKFLOW_APPLICATION_TIERCE,
  WORKFLOW_REFERENCE,
} from "../../src/coquille/identite-editeur.mjs";

const lire = (workflow) => readFile(new URL(`../../${workflow}`, import.meta.url), "utf8");
const reference = await lire(WORKFLOW_REFERENCE);
const tierce = await lire(WORKFLOW_APPLICATION_TIERCE);

function job(workflow, nom) {
  const trouve = workflow
    .split(/\n(?= {2}[\w-]+:\n)/u)
    .find((bloc) => bloc.startsWith(`  ${nom}:\n`));
  assert.ok(trouve, nom);
  return trouve;
}

function verifierPermissions(job, permissions) {
  const blocs = [...job.matchAll(/^ {4}permissions:\n((?: {6}[^\n]+\n)+)/gmu)];
  assert.deepEqual(
    blocs.map(([, bloc]) => bloc.trim().split(/\n {6}/u)),
    [permissions],
  );
}

function etapesDuJob(job) {
  return job
    .split(/\n {6}- /u)
    .slice(1)
    .map((etape) => etape.trimEnd());
}

const preparation = "node tools/publier-distribution-signee.mjs preparer";
const verification = [
  "name: Vérifier le bundle DSSE avec la racine embarquée",
  "        env:",
  "          BUNDLE: ${{ steps.attestation.outputs.bundle-path }}",
  "        run: |",
  '          cp -- "$BUNDLE" site-distribution/artifacts/application.json.sigstore.json',
  "          node tools/publier-distribution-signee.mjs verifier",
].join("\n");
const signature =
  /^name: Attester le descripteur\n {8}id: attestation\n {8}uses: actions\/attest-build-provenance@[^\n]+\n {8}with:\n {10}subject-path: site-distribution\/artifacts\/application\.json$/u;
const depotPages =
  /^uses: actions\/upload-pages-artifact@[^\n]+\n {8}with:\n {10}path: site-distribution$/u;
const deploiement = /^id: pages\n {8}uses: actions\/deploy-pages@[^\n]+$/u;
const permissionsDeSignature = ["contents: read", "id-token: write", "attestations: write"];

function verifierSignature(job, deploie) {
  assert.match(job, /^ {4}runs-on: ubuntu-24\.04$/mu);
  assert.doesNotMatch(job, /^ +(?:continue-on-error|cache):|\bnpm (?:ci|install)\b/mu);
  assert.match(job, /^ {10}package-manager-cache: false$/mu);
  const etapes = etapesDuJob(job);
  const attestation = etapes.findIndex((etape) => signature.test(etape));
  assert.ok(attestation >= 0, "attestation du descripteur");
  const depuisAttestation = etapes.slice(attestation);
  assert.equal(depuisAttestation.length, deploie ? 4 : 3);
  assert.equal(depuisAttestation[1], verification);
  assert.match(depuisAttestation[2], depotPages);
  if (deploie) assert.match(depuisAttestation[3], deploiement);
  return etapes.slice(0, attestation);
}

const signatureReference = job(reference, "distribution-signee");
const distribution = job(tierce, "distribution");

test("la référence attend la preuve de démarrage et dépose les octets attestés et vérifiés", () => {
  assert.match(signatureReference, /^ {4}needs: \[audits, image, publier\]$/mu);
  assert.match(signatureReference, /^ {4}if: inputs\.distribution-signee$/mu);
  assert.match(signatureReference, /^ {4}environment: distribution-signee$/mu);
  const publier = job(reference, "publier");
  const preuve = etapesDuJob(publier).find((etape) =>
    /^ {10}tests\/e2e\/publie-seul\.spec\.mjs$/mu.test(etape),
  );
  assert.ok(preuve, "preuve de démarrage sur l'arbre publié");
  assert.match(preuve, /^ {10}VAULT_E2E_EXIGER: "1"$/mu);
  assert.doesNotMatch(preuve, /^ {8}(?:if|continue-on-error):/mu);
  assert.doesNotMatch(publier, /^ {4}continue-on-error:/mu);
  verifierPermissions(signatureReference, permissionsDeSignature);
  assert.ok(verifierSignature(signatureReference, false).at(-1).endsWith(`run: ${preparation}`));
  const pages = job(reference, "pages-distribution");
  assert.match(pages, /^ {4}needs: distribution-signee$/mu);
  assert.match(pages, /^ {4}environment:\n {6}name: github-pages$/mu);
  assert.doesNotMatch(pages, /^ {4}(?:if|continue-on-error):/mu);
  verifierPermissions(pages, ["pages: write", "id-token: write"]);
  const etapesPages = etapesDuJob(pages);
  assert.equal(etapesPages.length, 1);
  assert.match(etapesPages[0], deploiement);
});

test("le workflow des forks fabrique en lecture seule et déploie les octets attestés et vérifiés", () => {
  assert.match(tierce, /^on:\n {2}push:\n {4}tags: \["v\[0-9\]\*\.\[0-9\]\*\.\[0-9\]\*"\]$/mu);
  assert.match(
    tierce,
    /^concurrency:\n {2}group: ouvrir-dans-un-coffre-\$\{\{ github\.ref \}\}$/mu,
  );
  const fabrication = job(tierce, "fabrication");
  assert.match(fabrication, /^ {4}if: github\.repository != 'pinfada\/railsbox-vault'$/mu);
  verifierPermissions(fabrication, ["contents: read"]);
  assert.doesNotMatch(
    fabrication,
    /actions\/(attest-build-provenance|upload-pages-artifact|deploy-pages)@/u,
  );
  const etapes = etapesDuJob(fabrication);
  let position = -1;
  for (const commande of [
    "npm ci",
    "npm run image:build",
    "npm run app:paquet",
    "fabriquer-l-instantane.mjs",
    preparation,
  ]) {
    position = etapes.at(-2).indexOf(commande, position + 1);
    assert.notEqual(position, -1, commande);
  }
  assert.match(
    etapes.at(-1),
    /^uses: actions\/upload-artifact@[^\n]+\n {8}with:\n {10}name: distribution-a-signer\n {10}path: site-distribution\n/u,
  );
  assert.match(distribution, /^ {4}needs: \[fabrication\]$/mu);
  assert.doesNotMatch(distribution, /^ {4}if:|\bpreparer\b/mu);
  assert.match(distribution, /^ {4}environment:\n {6}name: github-pages$/mu);
  verifierPermissions(distribution, [...permissionsDeSignature, "pages: write"]);
  const avantSignature = verifierSignature(distribution, true);
  assert.deepEqual(
    avantSignature.map((etape) => /^uses: actions\/([\w-]+)@/u.exec(etape)?.[1]),
    ["checkout", "setup-node", "download-artifact"],
  );
  assert.match(
    avantSignature.at(-1),
    /\n {10}name: distribution-a-signer\n {10}path: site-distribution$/u,
  );
});

function scriptDeGarde(premiereEtape, { exigeCommit = true } = {}) {
  if (exigeCommit) {
    assert.match(premiereEtape, /\n {8}env:\n {10}COMMIT_DEMANDE: \$\{\{ inputs\.commit \}\}\n/u);
  }
  const [entete, script] = premiereEtape.split("\n        run: |\n");
  assert.ok(script, "script de garde");
  assert.doesNotMatch(entete, /\n {8}continue-on-error:/u);
  assert.doesNotMatch(script, /\$\{\{/u);
  return script.replace(/^ {10}/gmu, "");
}

function statutDeLaGarde(script, env) {
  const resultat = spawnSync("bash", ["-e", "-c", script], { env, encoding: "utf8" });
  assert.ifError(resultat.error);
  return resultat.status;
}

test("avant la signature, seul un tag du dépôt de référence sans commit explicite passe", () => {
  const garde = etapesDuJob(signatureReference)[0];
  assert.doesNotMatch(garde, /^ {8}if:/mu);
  const script = scriptDeGarde(garde);
  const env = {
    GITHUB_REPOSITORY: IDENTITE_REFERENCE.depot,
    GITHUB_REF_TYPE: "tag",
    COMMIT_DEMANDE: "",
  };
  assert.equal(statutDeLaGarde(script, env), 0);
  for (const [cle, valeur] of Object.entries({
    GITHUB_REPOSITORY: "fork/railsbox-vault",
    GITHUB_REF_TYPE: "branch",
    COMMIT_DEMANDE: "v1.2.3",
  })) {
    assert.equal(statutDeLaGarde(script, { ...env, [cle]: valeur }), 1, cle);
  }
});

test("image refuse un commit explicite en mode signé avant de récupérer le dépôt", () => {
  const image = job(reference, "image");
  assert.doesNotMatch(image, /^ {4}continue-on-error:/mu);
  const [garde, checkout] = etapesDuJob(image);
  assert.match(garde, /^ {8}if: inputs\.distribution-signee$/mu);
  assert.match(checkout, /^ {8}uses: actions\/checkout@/mu);
  const script = scriptDeGarde(garde);
  assert.equal(statutDeLaGarde(script, { COMMIT_DEMANDE: "" }), 0);
  assert.equal(statutDeLaGarde(script, { COMMIT_DEMANDE: "v1.2.3" }), 1);
});

test("le workflow des forks refuse toute étiquette hors SemVer avant la fabrication", () => {
  const fabrication = job(tierce, "fabrication");
  assert.doesNotMatch(fabrication, /^ {4}continue-on-error:/mu);
  const garde = etapesDuJob(fabrication)[0];
  assert.match(garde, /^name: Exiger une étiquette SemVer vX\.Y\.Z$/mu);
  assert.doesNotMatch(garde, /^ {8}if:/mu);
  const script = scriptDeGarde(garde, { exigeCommit: false });
  assert.equal(statutDeLaGarde(script, { GITHUB_REF_NAME: "v1.2.3" }), 0);
  for (const tag of ["v0.1.0-rc1", "v01.0.0", "v1.2.3foo", "v1.2.3;id", "v1.2.3\nx"]) {
    assert.equal(statutDeLaGarde(script, { GITHUB_REF_NAME: tag }), 1, tag);
  }
});
