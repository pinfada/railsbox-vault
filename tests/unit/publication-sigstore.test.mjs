/**
 * Le VÉRIFICATEUR SIGSTORE dans l'arbre PUBLIÉ de la coquille (#347, tranche 3 ; ADR 0059 § 9, ADR
 * 0048 § 3). La coquille publiée doit vérifier une distribution signée HORS CONNEXION : le module
 * vendu et la racine de confiance sont donc servis par l'origine de confiance, épinglés par la
 * réserve du Service Worker, et leurs empreintes confrontées à `vendor/sigstore/MANIFEST.json` AVANT
 * que l'arbre ne parte. L'origine applicative n'en porte rien : elle ne vérifie pas de signature.
 */

import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { ARBRES } from "../../tools/publier-arborescences.mjs";
import { empreinte } from "../../tools/publier-inventaire.mjs";
import { SITUATIONS_EPINGLAGE, verifierEpinglageSigstore } from "../../tools/publier-sources.mjs";
import { epinglagesAttendus, fusionnerEpinglages } from "../../tools/publier.mjs";

const FICHIERS = [
  "vendor/sigstore/verificateur-sigstore.mjs",
  "vendor/sigstore/trusted_root.json",
  "vendor/sigstore/MANIFEST.json",
  "vendor/sigstore/LICENCES.txt",
];

const arbre = (nom) => ARBRES.find((candidat) => candidat.nom === nom);

test("la coquille PUBLIE le module vendu, la racine, leur manifeste et leurs licences", () => {
  const publies = arbre("coquille").sources.map(({ depuis }) => depuis);
  for (const fichier of FICHIERS) assert.ok(publies.includes(fichier), fichier);
  for (const { depuis, vers, role } of arbre("coquille").sources.filter(({ depuis }) =>
    depuis.startsWith("vendor/sigstore"),
  )) {
    assert.equal(vers, depuis, "servi à l'adresse que `import()` calcule depuis src/coquille");
    assert.ok(role.length > 80, `${depuis} nomme sa raison d'être servi`);
  }
});

test("l'origine APPLICATIVE ne publie rien de Sigstore : elle ne vérifie aucune signature", () => {
  assert.deepEqual(
    arbre("application").sources.filter(({ depuis }) => depuis.includes("sigstore")),
    [],
  );
});

test("l'épinglage Sigstore est attendu là où il est publié, et seulement là", () => {
  assert.equal(epinglagesAttendus(arbre("coquille")).sigstore, true);
  assert.equal(epinglagesAttendus(arbre("application")).sigstore, false);
  assert.equal(
    epinglagesAttendus({ sources: [{ depuis: "vendor/sigstore/trusted_root.json" }] }).sigstore,
    true,
  );
});

/** Un arbre publié dont les fichiers sont ceux du dépôt, ou altérés par `alterer`. */
async function arbrePublie({ alterer = {}, sans = [] } = {}) {
  const racine = await mkdtemp(join(tmpdir(), "vault-sigstore-"));
  await mkdir(join(racine, "vendor", "sigstore"), { recursive: true });
  for (const fichier of FICHIERS) {
    if (sans.includes(fichier)) continue;
    const octets = alterer[fichier] ?? (await readFile(fichier));
    await writeFile(join(racine, fichier), octets);
  }
  return racine;
}

const verifier = async (options) => {
  const racine = await arbrePublie(options);
  try {
    return await verifierEpinglageSigstore(racine, empreinte);
  } finally {
    await rm(racine, { recursive: true, force: true });
  }
};

test("un arbre conforme aux empreintes du manifeste est vérifié, sans écart", async () => {
  assert.deepEqual(await verifier(), {
    verifie: true,
    situation: SITUATIONS_EPINGLAGE.verifie,
    motif: null,
    ecarts: [],
  });
});

test("un manifeste ABSENT est une rupture nommée", async () => {
  const verdict = await verifier({ sans: ["vendor/sigstore/MANIFEST.json"] });
  assert.equal(verdict.verifie, false);
  assert.equal(verdict.situation, SITUATIONS_EPINGLAGE.manifesteAbsent);
});

test("un manifeste illisible ou incomplet est une rupture nommée, jamais une exception", async () => {
  const modele = JSON.parse(await readFile("vendor/sigstore/MANIFEST.json", "utf8"));
  const cas = [
    "pas du json",
    JSON.stringify({ ...modele, artefacts: [] }),
    JSON.stringify({ ...modele, artefacts: [{ name: "x", sha256: "court" }] }),
    JSON.stringify({ ...modele, artefacts: [{ ...modele.artefacts[0], name: 3 }] }),
    JSON.stringify({ ...modele, racine: { ...modele.racine, sha256: "court" } }),
    JSON.stringify({ ...modele, racine: { ...modele.racine, fichier: 3 } }),
    JSON.stringify({ ...modele, racine: null }),
  ];
  for (const manifeste of cas) {
    const verdict = await verifier({
      alterer: { "vendor/sigstore/MANIFEST.json": Buffer.from(manifeste) },
    });
    assert.equal(verdict.verifie, false, manifeste.slice(0, 40));
    assert.equal(verdict.situation, SITUATIONS_EPINGLAGE.manifesteAbsent);
    assert.equal(verdict.motif, "manifeste illisible");
  }
});

test("un module altéré d'un octet est un écart d'empreinte, nommé", async () => {
  const octets = await readFile("vendor/sigstore/verificateur-sigstore.mjs");
  const altere = Buffer.concat([octets, Buffer.from("\n")]);
  const verdict = await verifier({
    alterer: { "vendor/sigstore/verificateur-sigstore.mjs": altere },
  });
  assert.equal(verdict.verifie, true);
  assert.equal(verdict.ecarts.length, 1);
  assert.equal(verdict.ecarts[0].artefact, "verificateur-sigstore.mjs");
  assert.equal(verdict.ecarts[0].motif, "empreinte");
});

test("une racine de confiance substituée est un écart d'empreinte, nommé", async () => {
  const verdict = await verifier({
    alterer: { "vendor/sigstore/trusted_root.json": Buffer.from("{}") },
  });
  assert.equal(verdict.ecarts.length, 1);
  assert.equal(verdict.ecarts[0].artefact, "trusted_root.json");
  assert.equal(verdict.ecarts[0].motif, "empreinte");
});

test("un module ou une racine ABSENTS de l'arbre sont un écart, jamais une lacune tolérée", async () => {
  for (const [fichier, nom] of [
    ["vendor/sigstore/verificateur-sigstore.mjs", "verificateur-sigstore.mjs"],
    ["vendor/sigstore/trusted_root.json", "trusted_root.json"],
  ]) {
    const verdict = await verifier({ sans: [fichier] });
    assert.deepEqual(verdict.ecarts, [{ artefact: nom, motif: "absent de l'arbre publié" }]);
  }
});

test("la fusion des épinglages porte Sigstore : un écart est une RUPTURE, un manifeste absent aussi", async () => {
  const racine = await arbrePublie({
    alterer: { "vendor/sigstore/trusted_root.json": Buffer.from("x") },
  });
  try {
    const verdict = await fusionnerEpinglages(racine, empreinte, { sigstore: true });
    assert.equal(verdict.attendus, 1);
    assert.equal(verdict.rupture, true);
    assert.deepEqual(
      verdict.ecarts.map(({ epinglage, artefact }) => [epinglage, artefact]),
      [["sigstore", "trusted_root.json"]],
    );
  } finally {
    await rm(racine, { recursive: true, force: true });
  }
  const sans = await arbrePublie({ sans: ["vendor/sigstore/MANIFEST.json"] });
  try {
    const verdict = await fusionnerEpinglages(sans, empreinte, { sigstore: true });
    assert.equal(verdict.verifie, false);
    assert.equal(verdict.rupture, true);
    assert.match(verdict.motif, /^sigstore : manifeste absent$/);
  } finally {
    await rm(sans, { recursive: true, force: true });
  }
});
