/**
 * La DISTRIBUTION SIGNÉE, de bout en bout, côté coquille (#347, ADR 0059 §§ 2, 3, 4, 7, 9) :
 * vérification cryptographique du bundle, liaison du sujet aux octets reçus, identité stricte,
 * plancher signé monotone — dans cet ordre, et chacune avec SON refus.
 *
 * Deux sortes d'épreuves :
 *  - sur de VRAIS bundles (provenances npm) : la cryptographie passe, et c'est la liaison d'identité
 *    qui refuse (aucun d'eux n'est signé par `pinfada/railsbox-vault`) ;
 *  - avec un vérificateur COMPTE-RENDU injecté : l'identité de l'éditeur épinglé, qu'aucun bundle
 *    réel ne porte tant que `publication.yml` n'a jamais signé (ADR 0059, « non prouvé »). Le
 *    vérificateur injecté ne rend que ce que la vraie fonction rend : les épreuves tiennent l'ORDRE
 *    et la LIAISON, pas la cryptographie, déjà tenue par `coquille-verificateur-sigstore.test.mjs`.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { verifierDistributionSignee } from "../../src/coquille/distribution-signee.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";

const dossier = new URL("../fixtures/sigstore/", import.meta.url);
const lireJson = async (url) => JSON.parse(await readFile(url, "utf8"));
const racine = () => lireJson(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url));

// --- Sur de vrais bundles ----------------------------------------------------------------------

test("vrai bundle npm : la signature est bonne, l'artefact correspond, l'identité n'est pas la nôtre", async () => {
  const octets = await readFile(new URL("semver-7.7.3.tgz", dossier));
  const r = await verifierDistributionSignee({
    bundle: await lireJson(new URL("semver-7.7.3.sigstore.json", dossier)),
    octets,
    racine: await racine(),
    epinglage: IDENTITE_REFERENCE,
    tag: "v7.7.3",
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, C.editeurInattendu);
  assert.equal(r.raison, "urlDepot", "la cryptographie a passé : c'est le DÉPÔT qui est refusé");
  assert.ok(Object.isFrozen(r));
});

test("vrai bundle, mais octets reçus ≠ octets signés : refusé AVANT toute identité", async () => {
  const octets = Buffer.from(await readFile(new URL("semver-7.7.3.tgz", dossier)));
  octets[0] ^= 1;
  const r = await verifierDistributionSignee({
    bundle: await lireJson(new URL("semver-7.7.3.sigstore.json", dossier)),
    octets,
    racine: await racine(),
    epinglage: IDENTITE_REFERENCE,
    tag: "v7.7.3",
  });
  assert.equal(r.code, C.distributionNonSignee);
  assert.equal(r.raison, "sujet-absent");
});

test("vrai bundle d'un autre artefact : le sujet n'est pas celui des octets reçus", async () => {
  const r = await verifierDistributionSignee({
    bundle: await lireJson(new URL("semver-7.7.3.sigstore.json", dossier)),
    octets: await readFile(new URL("esbuild-0.28.2.tgz", dossier)),
    racine: await racine(),
    epinglage: IDENTITE_REFERENCE,
    tag: "v7.7.3",
  });
  assert.equal(r.raison, "sujet-absent");
});

test("sans bundle : DISTRIBUTION_NON_SIGNEE ; racine dépassée : son propre code", async () => {
  const octets = await readFile(new URL("semver-7.7.3.tgz", dossier));
  const base = { octets, epinglage: IDENTITE_REFERENCE, tag: "v7.7.3" };
  const sans = await verifierDistributionSignee({
    ...base,
    bundle: undefined,
    racine: await racine(),
  });
  assert.equal(sans.code, C.distributionNonSignee);
  const vieille = await racine();
  vieille.tlogs = [];
  const r = await verifierDistributionSignee({
    ...base,
    bundle: await lireJson(new URL("semver-7.7.3.sigstore.json", dossier)),
    racine: vieille,
  });
  assert.equal(r.code, C.racineDeConfianceDepassee);
});

// --- Avec l'identité de l'éditeur épinglé, par un vérificateur injecté -------------------------

const EPINGLAGE = Object.freeze({
  depot: "owner/appli",
  idDepot: "123456",
  workflow: WORKFLOW_APPLICATION_TIERCE,
  emetteur: EMETTEUR_GITHUB_ACTIONS,
  runner: RUNNER_GITHUB_HEBERGE,
});

const certificatDe = (tag, surcharge = {}) => {
  const url = `https://github.com/${EPINGLAGE.depot}`;
  const uri = `${url}/${EPINGLAGE.workflow}@refs/tags/${tag}`;
  return {
    emetteur: EPINGLAGE.emetteur,
    runner: EPINGLAGE.runner,
    urlDepot: url,
    idDepot: EPINGLAGE.idDepot,
    reference: `refs/tags/${tag}`,
    san: uri,
    buildSignerUri: uri,
    ...surcharge,
  };
};

const descripteur = (version, plancher) =>
  Buffer.from(JSON.stringify({ application: { version }, ...(plancher ? { plancher } : {}) }));

const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

/** Un vérificateur qui rend ce que la vraie fonction rendrait pour un bundle valide. */
const verificateurQuiRend =
  (certificat, octets, digest = { sha256: sha256(octets) }) =>
  async () =>
    Object.freeze({ ok: true, certificat, sujets: [{ nom: "application.json", digest }] });

async function verifier({
  tag = "v1.4.0",
  version = "1.4.0",
  plancher,
  plancherVu,
  surcharge,
  digest,
} = {}) {
  const octets = descripteur(version, plancher);
  return verifierDistributionSignee(
    {
      bundle: {},
      octets,
      racine: {},
      epinglage: EPINGLAGE,
      tag,
      plancherVu,
    },
    { verifierBundle: verificateurQuiRend(certificatDe(tag, surcharge), octets, digest) },
  );
}

test("l'éditeur épinglé, sur la bonne étiquette, avec la bonne version : accepté", async () => {
  const r = await verifier();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.version, "1.4.0");
  assert.equal(r.nouveauPlancher, null);
  assert.equal(r.certificat.idDepot, "123456");
  assert.ok(Object.isFrozen(r));
});

test("chaque champ d'identité inattendu : EDITEUR_INATTENDU, avec sa raison", async () => {
  const cas = {
    emetteur: { emetteur: "https://autre" },
    runner: { runner: "self-hosted" },
    urlDepot: { urlDepot: "https://github.com/owner/appli-piege" },
    idDepot: { idDepot: "999" },
    reference: { reference: "refs/heads/main" },
    san: { san: "https://github.com/owner/appli/.github/workflows/autre.yml@refs/tags/v1.4.0" },
    buildSignerUri: {
      buildSignerUri: "https://github.com/owner/appli/.github/workflows/autre.yml@refs/tags/v1.4.0",
    },
  };
  for (const [raison, surcharge] of Object.entries(cas)) {
    const r = await verifier({ surcharge });
    assert.equal(r.code, C.editeurInattendu, raison);
    assert.equal(r.raison, raison);
  }
});

test("la version du descripteur diffère de l'étiquette : EDITEUR_INATTENDU", async () => {
  const r = await verifier({ tag: "v2.0.0", version: "1.0.0" });
  assert.equal(r.code, C.editeurInattendu);
  assert.equal(r.raison, "version-tag");
});

test("un descripteur sans version ne se lie à aucune étiquette", async () => {
  const octets = Buffer.from("{}");
  const r = await verifierDistributionSignee(
    { bundle: {}, octets, racine: {}, epinglage: EPINGLAGE, tag: "v1.4.0" },
    { verifierBundle: verificateurQuiRend(certificatDe("v1.4.0"), octets) },
  );
  assert.equal(r.code, C.editeurInattendu);
  assert.equal(r.raison, "version-tag");
});

test("un descripteur qui n'est pas du JSON : refusé, sans exception", async () => {
  const octets = Buffer.from("pas du json");
  const r = await verifierDistributionSignee(
    { bundle: {}, octets, racine: {}, epinglage: EPINGLAGE, tag: "v1.4.0" },
    { verifierBundle: verificateurQuiRend(certificatDe("v1.4.0"), octets) },
  );
  assert.equal(r.code, C.distributionNonSignee);
  assert.equal(r.raison, "descripteur-illisible");
});

test("le plancher signé relève le plancher vu, monotone", async () => {
  const r = await verifier({
    version: "1.4.1",
    tag: "v1.4.1",
    plancher: "1.4.1",
    plancherVu: "1.2.0",
  });
  assert.equal(r.ok, true);
  assert.equal(r.nouveauPlancher, "1.4.1");
  const garde = await verifier({ plancherVu: "1.4.0" });
  assert.equal(garde.nouveauPlancher, "1.4.0", "un plancher n'est jamais abaissé");
});

test("rejeu d'une ancienne version signée sous un plancher déjà vu : refusé", async () => {
  const r = await verifier({ version: "1.3.0", tag: "v1.3.0", plancherVu: "1.4.1" });
  assert.equal(r.ok, false);
  assert.equal(r.code, C.applicationAnterieure);
  assert.equal(r.raison, "version-sous-plancher");
  assert.equal(r.nouveauPlancher, "1.4.1");
});

test("un plancher du descripteur supérieur à sa propre version refuse cette version", async () => {
  const r = await verifier({ version: "1.4.0", plancher: "1.5.0" });
  assert.equal(r.code, C.applicationAnterieure);
});

test("un plancher du descripteur qui n'est pas une version est refusé", async () => {
  const r = await verifier({ plancher: "demain" });
  assert.equal(r.code, C.distributionNonSignee);
  assert.equal(r.raison, "plancher-invalide");
});

test("le sujet : l'empreinte SHA-256 ou SHA-512, toutes celles que l'énoncé nomme doivent concorder", async () => {
  const octets = descripteur("1.4.0");
  const sha512 = createHash("sha512").update(octets).digest("hex");
  const faux = "0".repeat(64);
  const cas = [
    [{ sha256: sha256(octets) }, true],
    [{ sha512 }, true],
    [{ sha256: sha256(octets), sha512 }, true],
    [{ sha256: sha256(octets), sha512: "0".repeat(128) }, false],
    [{ sha256: faux }, false],
    [{ sha1: "abc" }, false],
    [{}, false],
    [{ sha256: sha256(octets).toUpperCase() }, false],
  ];
  for (const [digest, attendu] of cas) {
    const r = await verifier({ digest });
    assert.equal(r.ok, attendu, JSON.stringify(digest));
    if (!attendu) assert.equal(r.raison, "sujet-absent");
  }
});

test("n'importe lequel des sujets de l'énoncé peut être le descripteur", async () => {
  const octets = descripteur("1.4.0");
  const r = await verifierDistributionSignee(
    { bundle: {}, octets, racine: {}, epinglage: EPINGLAGE, tag: "v1.4.0" },
    {
      verifierBundle: async () => ({
        ok: true,
        certificat: certificatDe("v1.4.0"),
        sujets: [
          { nom: "autre", digest: { sha256: "0".repeat(64) } },
          { nom: "application.json", digest: { sha256: sha256(octets) } },
        ],
      }),
    },
  );
  assert.equal(r.ok, true);
});

test("un refus cryptographique est rendu tel quel, sans identité ni plancher", async () => {
  const r = await verifierDistributionSignee(
    { bundle: {}, octets: descripteur("1.4.0"), racine: {}, epinglage: EPINGLAGE, tag: "v1.4.0" },
    {
      verifierBundle: async () =>
        Object.freeze({ ok: false, code: C.racineDeConfianceDepassee, raison: "x" }),
    },
  );
  assert.deepEqual({ ...r }, { ok: false, code: C.racineDeConfianceDepassee, raison: "x" });
});

test("un épinglage ou une étiquette invalides : refusés par la liaison d'identité", async () => {
  const octets = descripteur("1.4.0");
  const dep = { verifierBundle: verificateurQuiRend(certificatDe("v1.4.0"), octets) };
  const base = { bundle: {}, octets, racine: {}, epinglage: EPINGLAGE, tag: "v1.4.0" };
  assert.equal(
    (await verifierDistributionSignee({ ...base, epinglage: {} }, dep)).raison,
    "epinglage-invalide",
  );
  assert.equal(
    (await verifierDistributionSignee({ ...base, tag: "latest" }, dep)).raison,
    "tag-invalide",
  );
});
