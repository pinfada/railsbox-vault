import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import {
  contexteDePublication,
  verifierDistribution,
} from "../../tools/publier-distribution-signee.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const EDITEUR = {
  depot: "Mon-Organisation/Mon-Application",
  idDepot: "123456",
  workflow: WORKFLOW_APPLICATION_TIERCE,
  emetteur: EMETTEUR_GITHUB_ACTIONS,
  runner: RUNNER_GITHUB_HEBERGE,
};
const TAG = "v1.0.0";
const REF = `refs/tags/${TAG}`;
const PREFIXE = "/distributions/github.com/Mon-Organisation/Mon-Application/";
const LATEST = '{"tag":"v1.0.0"}\n';

function environnement({ depot, idDepot, workflow }, tag = TAG, ref = `refs/tags/${tag}`) {
  return {
    GITHUB_REPOSITORY: depot,
    GITHUB_REPOSITORY_ID: idDepot,
    GITHUB_REF: ref,
    GITHUB_REF_NAME: tag,
    GITHUB_WORKFLOW_REF: `${depot}/${workflow}@${ref}`,
  };
}

for (const epinglage of [IDENTITE_REFERENCE, EDITEUR]) {
  test(`contexte de publication valide pour ${epinglage.depot}`, () => {
    assert.deepEqual(contexteDePublication(environnement(epinglage)), {
      source: "artifacts",
      site: "site-distribution",
      depot: epinglage.depot,
      tag: TAG,
      epinglage,
    });
  });
}

const env = environnement(EDITEUR);
const contextesRefuses = [
  ["dépôt mal formé", environnement({ ...EDITEUR, depot: "alice/demo/autre" })],
  ["owner impropre au relais", environnement({ ...EDITEUR, depot: "-alice/demo" })],
  ["dépôt absent", environnement({ ...EDITEUR, depot: undefined })],
  ["idDepot de référence différent", environnement({ ...IDENTITE_REFERENCE, idDepot: "123" })],
  ["idDepot tiers invalide", { ...env, GITHUB_REPOSITORY_ID: "0123" }],
  ["idDepot absent", { ...env, GITHUB_REPOSITORY_ID: undefined }],
  ["tag hors SemVer strict", environnement(EDITEUR, "v01.0.0")],
  ["tag absent", { ...environnement(EDITEUR, "undefined"), GITHUB_REF_NAME: undefined }],
  ["ref de branche", environnement(EDITEUR, TAG, `refs/heads/${TAG}`)],
  ["ref sur un autre tag", environnement(EDITEUR, TAG, "refs/tags/v2.0.0")],
  ["ref absente", { ...env, GITHUB_REF: undefined }],
  [
    "workflow tiers différent",
    environnement({ ...EDITEUR, workflow: IDENTITE_REFERENCE.workflow }),
  ],
  [
    "workflow de référence différent",
    environnement({ ...IDENTITE_REFERENCE, workflow: EDITEUR.workflow }),
  ],
  [
    "mauvaise casse du workflow ref",
    { ...env, GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF.toLowerCase() },
  ],
  ["workflow ref absent", { ...env, GITHUB_WORKFLOW_REF: undefined }],
  ["environnement vide", {}],
];

for (const [motif, environnement] of contextesRefuses) {
  test(`contexte refusé si ${motif}`, () => {
    assert.throws(() => contexteDePublication(environnement), /workflow de l'éditeur/u);
  });
}

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), "vault-distribution-signee-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

function certificatDeLEditeur() {
  const urlDepot = `https://github.com/${EDITEUR.depot}`;
  const uri = `${urlDepot}/${EDITEUR.workflow}@${REF}`;
  return {
    emetteur: EDITEUR.emetteur,
    runner: EDITEUR.runner,
    idDepot: EDITEUR.idDepot,
    urlDepot,
    reference: REF,
    san: uri,
    buildSignerUri: uri,
  };
}

async function distribution(t, { prefixe = PREFIXE, latest = LATEST } = {}) {
  const site = await dossierTemporaire(t);
  const dossier = join(site, "artifacts");
  await mkdir(dossier);
  const octets = JSON.stringify({ ...descripteurDEpreuve(), prefixeDesArtefacts: prefixe });
  await writeFile(join(dossier, "application.json"), octets);
  await writeFile(join(dossier, "application.json.sigstore.json"), "bundle d'épreuve");
  await writeFile(join(dossier, "latest.json"), latest);
  const verifierBundle = async ({ bundle, racine }) => {
    assert.equal(bundle.toString(), "bundle d'épreuve");
    assert.ok(racine.tlogs.length > 0);
    return {
      ok: true,
      certificat: certificatDeLEditeur(),
      sujets: [{ digest: { sha256: createHash("sha256").update(octets).digest("hex") } }],
    };
  };
  const verifier = (verifierInjecte = verifierBundle) =>
    verifierDistribution(
      { site, depot: EDITEUR.depot, tag: TAG, epinglage: EDITEUR },
      { verifierBundle: verifierInjecte },
    );
  return { verifier };
}

test("descripteur signé avec le préfixe et le pointeur attendus accepté", async (t) => {
  const { verifier } = await distribution(t);
  await verifier();
});

test("un refus Sigstore arrête la vérification", async (t) => {
  const { verifier } = await distribution(t);
  const code = C.distributionNonSignee;
  await assert.rejects(
    () => verifier(async () => ({ ok: false, code, raison: "bundle-invalide" })),
    {
      message: `Vérification Sigstore refusée (${code}, bundle-invalide).`,
    },
  );
});

for (const [nom, options, motif] of [
  [
    "préfixe d'un autre dépôt",
    { prefixe: "/distributions/github.com/alice/demo/" },
    /préfixe d'artefacts hors de la distribution/u,
  ],
  [
    "préfixe de casse différente",
    { prefixe: "/distributions/github.com/mon-organisation/mon-application/" },
    /préfixe d'artefacts hors de la distribution/u,
  ],
  ["latest sur une autre version", { latest: '{"tag":"v2.0.0"}\n' }, /latest\.json diverge/u],
  ["latest non canonique", { latest: '{ "tag": "v1.0.0" }\n' }, /latest\.json diverge/u],
]) {
  test(`après vérification du bundle, refus pour ${nom}`, async (t) => {
    const { verifier } = await distribution(t, options);
    await assert.rejects(verifier, motif);
  });
}

test("l'appel CLI via un lien symbolique exécute la vérification", async (t) => {
  const dossier = await dossierTemporaire(t);
  const cible = fileURLToPath(
    new URL("../../tools/publier-distribution-signee.mjs", import.meta.url),
  );
  const lien = join(dossier, "publier.mjs");
  await symlink(cible, lien);
  const resultat = spawnSync(process.execPath, [lien, "verifier"], {
    cwd: dossier,
    env,
    encoding: "utf8",
  });
  assert.ifError(resultat.error);
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /ENOENT.*site-distribution\/artifacts\/application\.json/u);
});
