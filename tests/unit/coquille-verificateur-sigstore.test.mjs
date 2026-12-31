/**
 * Le VÉRIFICATEUR CRYPTOGRAPHIQUE Sigstore sans clé (#347, ADR 0059 §§ 2, 7, 9), sur de VRAIS bundles.
 *
 * Les fixtures sont des provenances npm réelles, émises par GitHub Actions et consignées dans Rekor :
 * `semver@7.7.3` (npm/node-semver), `@sigstore/verify@3.1.1` (sigstore/sigstore-js),
 * `esbuild@0.28.2` (evanw/esbuild) — trois dépôts — et `@pnpm/exe@12.26.0` (pnpm/pnpm), signé depuis
 * `refs/tags/v12.26.0`. La racine est `vendor/sigstore/trusted_root.json`, celle que la coquille
 * embarque. Aucun réseau, aucune horloge : l'horodatage pris en compte est celui de Rekor.
 *
 * Ce que ces épreuves tiennent :
 *  - la chaîne Fulcio, le SCT, l'entrée Rekor (SET et preuve d'inclusion) et la signature DSSE sont
 *    vérifiés, et le certificat est rendu SOUS LA FORME que `verifierIdentiteEditeur` attend ;
 *  - toute altération rend `DISTRIBUTION_NON_SIGNEE`, jamais un « ok » ni une exception ;
 *  - une racine qui ne connaît pas l'AC, le journal ou l'horodatage du bundle rend
 *    `RACINE_DE_CONFIANCE_DEPASSEE`, DISTINCT d'une signature invalide (ADR 0059 § 7).
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import {
  certificatDeLIdentite,
  raisonDeForme,
  sujetsDeLEnonce,
  verifierBundleSigstore,
} from "../../src/coquille/verificateur-sigstore.mjs";

const dossier = new URL("../fixtures/sigstore/", import.meta.url);
const lire = async (nom) => JSON.parse(await readFile(new URL(nom, dossier), "utf8"));
const racineProduit = async () =>
  JSON.parse(
    await readFile(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url), "utf8"),
  );

const PROVENANCES = [
  {
    fichier: "semver-7.7.3.sigstore.json",
    depot: "npm/node-semver",
    idDepot: "1357199",
    workflow: ".github/workflows/release-integration.yml",
    reference: "refs/heads/main",
  },
  {
    fichier: "verify-3.1.1.sigstore.json",
    depot: "sigstore/sigstore-js",
    idDepot: "495574555",
    workflow: ".github/workflows/release.yml",
    reference: "refs/heads/main",
  },
  {
    fichier: "esbuild-0.28.2.sigstore.json",
    depot: "evanw/esbuild",
    idDepot: "61137153",
    workflow: ".github/workflows/publish.yml",
    reference: "refs/heads/main",
  },
  {
    fichier: "exe-12.26.0.sigstore.json",
    depot: "pnpm/pnpm",
    idDepot: "50565430",
    workflow: ".github/workflows/release.yml",
    reference: "refs/tags/v12.26.0",
  },
];

for (const p of PROVENANCES) {
  test(`${p.fichier} : la provenance réelle se vérifie et rend l'identité attendue`, async () => {
    const resultat = await verifierBundleSigstore({
      bundle: await lire(p.fichier),
      racine: await racineProduit(),
    });
    assert.equal(resultat.ok, true, JSON.stringify(resultat));
    const url = `https://github.com/${p.depot}`;
    const uri = `${url}/${p.workflow}@${p.reference}`;
    assert.deepEqual(resultat.certificat, {
      emetteur: "https://token.actions.githubusercontent.com",
      runner: "github-hosted",
      urlDepot: url,
      idDepot: p.idDepot,
      reference: p.reference,
      san: uri,
      buildSignerUri: uri,
    });
    assert.ok(Array.isArray(resultat.sujets) && resultat.sujets.length === 1);
    assert.match(resultat.sujets[0].digest.sha512, /^[0-9a-f]{128}$/);
    assert.ok(Object.isFrozen(resultat) && Object.isFrozen(resultat.certificat));
  });
}

test("le bundle peut arriver en texte JSON ou en octets, comme il est servi", async () => {
  const texte = await readFile(new URL("semver-7.7.3.sigstore.json", dossier), "utf8");
  const racine = await racineProduit();
  assert.equal((await verifierBundleSigstore({ bundle: texte, racine })).ok, true);
  assert.equal(
    (await verifierBundleSigstore({ bundle: new TextEncoder().encode(texte), racine })).ok,
    true,
  );
});

// --- Ce qui n'est pas un bundle, ou pas celui qu'on attend -------------------------------------

const REFUS_SIGNATURE = C.distributionNonSignee;

async function refus(bundle, raison, racine, code = REFUS_SIGNATURE) {
  const r = await verifierBundleSigstore({ bundle, racine: racine ?? (await racineProduit()) });
  assert.equal(r.ok, false, `un refus était attendu pour « ${raison} »`);
  assert.equal(r.code, code, `${raison} : ${JSON.stringify(r)}`);
  assert.ok(Object.isFrozen(r));
  assert.equal(r.certificat, undefined, "un refus ne livre aucune identité");
  return r;
}

test("aucun bundle, bundle illisible ou hors schéma : DISTRIBUTION_NON_SIGNEE", async () => {
  for (const [bundle, raison] of [
    [undefined, "absent"],
    [null, "null"],
    ["", "vide"],
    ["{pas du json", "texte illisible"],
    [42, "nombre"],
    [[], "tableau"],
    [{}, "objet vide"],
    [{ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" }, "sans matériel"],
    [new Uint8Array([1, 2, 3]), "octets illisibles"],
  ]) {
    const r = await refus(bundle, raison);
    assert.equal(r.raison, "bundle-illisible", raison);
  }
});

test("un bundle à clé publique (npm publish), sans certificat Fulcio, est refusé", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  delete b.verificationMaterial.certificate;
  b.verificationMaterial.publicKey = { hint: "SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U" };
  assert.equal((await refus(b, "clé publique")).raison, "materiel-de-cle-attendu-certificat");
});

test("une signature de message (sans énoncé in-toto) est refusée : aucun sujet à lier", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  delete b.dsseEnvelope;
  b.messageSignature = {
    messageDigest: { algorithm: "SHA2_256", digest: "AAAA" },
    signature: "AAAA",
  };
  assert.equal((await refus(b, "messageSignature")).raison, "enveloppe-in-toto-attendue");
});

test("un type d'enveloppe autre que in-toto est refusé", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  b.dsseEnvelope.payloadType = "text/plain";
  assert.equal((await refus(b, "payloadType")).raison, "enveloppe-in-toto-attendue");
});

// --- Altérations cryptographiques : tout est SIGNATURE_INVALIDE ---------------------------------

const alterer = (base64) => {
  const octets = Buffer.from(base64, "base64");
  octets[octets.length - 1] ^= 1;
  return octets.toString("base64");
};

test("signature DSSE altérée d'un bit : refusée", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  b.dsseEnvelope.signatures[0].sig = alterer(b.dsseEnvelope.signatures[0].sig);
  assert.equal((await refus(b, "signature")).raison, "signature-invalide");
});

test("énoncé DSSE réécrit (autre sujet) sous la même signature : refusé", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  const enonce = JSON.parse(Buffer.from(b.dsseEnvelope.payload, "base64").toString("utf8"));
  enonce.subject[0].digest.sha512 = "0".repeat(128);
  b.dsseEnvelope.payload = Buffer.from(JSON.stringify(enonce)).toString("base64");
  assert.equal((await refus(b, "payload réécrit")).raison, "signature-invalide");
});

test("certificat d'un AUTRE dépôt greffé sur la signature : refusé", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  const autre = await lire("verify-3.1.1.sigstore.json");
  b.verificationMaterial.certificate = autre.verificationMaterial.certificate;
  assert.equal((await refus(b, "certificat greffé")).raison, "signature-invalide");
});

test("certificat altéré d'un bit : refusé", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  b.verificationMaterial.certificate.rawBytes = alterer(
    b.verificationMaterial.certificate.rawBytes,
  );
  assert.equal((await refus(b, "certificat altéré")).raison, "signature-invalide");
});

/** Ce que la FORME du bundle refuse avant toute cryptographie ; le reste est une signature fausse. */
const RAISON_ATTENDUE = {
  "SET retiré": "preuve-de-journal-incomplete",
  "entrées retirées": "preuve-de-journal-incomplete",
  "preuve d'inclusion retirée": "bundle-illisible",
};

test("entrée Rekor : SET altéré, SET retiré, preuve d'inclusion altérée, entrées retirées", async () => {
  const modifs = {
    "SET altéré": (b) => {
      const p = b.verificationMaterial.tlogEntries[0].inclusionPromise;
      p.signedEntryTimestamp = alterer(p.signedEntryTimestamp);
    },
    "SET retiré": (b) => {
      delete b.verificationMaterial.tlogEntries[0].inclusionPromise;
    },
    // `rootHash` est une copie redondante du point de contrôle signé : la bibliothèque compare la
    // preuve au point de contrôle, pas à ce champ. Ce sont le chemin et le point de contrôle qui
    // portent la preuve.
    "chemin de la preuve d'inclusion altéré": (b) => {
      const preuve = b.verificationMaterial.tlogEntries[0].inclusionProof;
      preuve.hashes[0] = alterer(preuve.hashes[0]);
    },
    "point de contrôle altéré": (b) => {
      const preuve = b.verificationMaterial.tlogEntries[0].inclusionProof;
      preuve.checkpoint.envelope = preuve.checkpoint.envelope.replace(/\n\n/, "\nX\n\n");
    },
    "preuve d'inclusion retirée": (b) => {
      delete b.verificationMaterial.tlogEntries[0].inclusionProof;
    },
    "horodatage réécrit": (b) => {
      b.verificationMaterial.tlogEntries[0].integratedTime = "1700000000";
    },
    "entrées retirées": (b) => {
      b.verificationMaterial.tlogEntries = [];
    },
  };
  for (const [nom, modifier] of Object.entries(modifs)) {
    const b = await lire("semver-7.7.3.sigstore.json");
    modifier(b);
    const r = await refus(b, nom);
    assert.equal(r.raison, RAISON_ATTENDUE[nom] ?? "signature-invalide", nom);
  }
});

test("chaîne Fulcio rompue (intermédiaire absent de la racine) : refusé, ce n'est pas une racine dépassée", async () => {
  const racine = await racineProduit();
  for (const ac of racine.certificateAuthorities) ac.certChain.certificates.splice(1, 1);
  await refus(await lire("semver-7.7.3.sigstore.json"), "hors chaîne", racine);
});

// --- La racine de confiance dépassée : un refus DISTINCT ----------------------------------------

const DEPASSEE = C.racineDeConfianceDepassee;

test("racine sans aucune AC, ou dont les AC sont closes avant le bundle : RACINE_DEPASSEE", async () => {
  const sansAc = await racineProduit();
  sansAc.certificateAuthorities = [];
  const r = await refus(await lire("semver-7.7.3.sigstore.json"), "sans AC", sansAc, DEPASSEE);
  assert.equal(r.raison, "autorite-de-certification-inconnue");

  const close = await racineProduit();
  for (const ac of close.certificateAuthorities) {
    ac.validFor = { start: "2021-01-01T00:00:00Z", end: "2023-01-01T00:00:00Z" };
  }
  await refus(await lire("semver-7.7.3.sigstore.json"), "AC close", close, DEPASSEE);

  const future = await racineProduit();
  for (const ac of future.certificateAuthorities) ac.validFor = { start: "2030-01-01T00:00:00Z" };
  await refus(await lire("semver-7.7.3.sigstore.json"), "AC future", future, DEPASSEE);
});

test("racine sans le journal Rekor du bundle, ou à clé de journal close : RACINE_DEPASSEE", async () => {
  const sans = await racineProduit();
  sans.tlogs = [];
  const r = await refus(await lire("semver-7.7.3.sigstore.json"), "sans Rekor", sans, DEPASSEE);
  assert.equal(r.raison, "journal-de-transparence-inconnu");

  const autre = await racineProduit();
  for (const t of autre.tlogs) t.logId.keyId = Buffer.alloc(32, 7).toString("base64");
  await refus(await lire("semver-7.7.3.sigstore.json"), "autre journal", autre, DEPASSEE);

  const clos = await racineProduit();
  for (const t of clos.tlogs) {
    t.publicKey.validFor = { start: "2021-01-01T00:00:00Z", end: "2023-01-01T00:00:00Z" };
  }
  await refus(await lire("semver-7.7.3.sigstore.json"), "Rekor clos", clos, DEPASSEE);
});

test("racine sans le journal CT du SCT du certificat : RACINE_DEPASSEE", async () => {
  const sans = await racineProduit();
  sans.ctlogs = [];
  const r = await refus(await lire("semver-7.7.3.sigstore.json"), "sans CT", sans, DEPASSEE);
  assert.equal(r.raison, "journal-ct-inconnu");

  const autre = await racineProduit();
  for (const t of autre.ctlogs) t.logId.keyId = Buffer.alloc(32, 9).toString("base64");
  await refus(await lire("semver-7.7.3.sigstore.json"), "autre CT", autre, DEPASSEE);

  const clos = await racineProduit();
  for (const t of clos.ctlogs) {
    t.publicKey.validFor = { start: "2021-01-01T00:00:00Z", end: "2023-01-01T00:00:00Z" };
  }
  await refus(await lire("semver-7.7.3.sigstore.json"), "CT clos", clos, DEPASSEE);
});

test("une racine illisible est une coquille en retard ou corrompue, pas une signature invalide", async () => {
  const complete = await racineProduit();
  const partielles = ["certificateAuthorities", "tlogs", "ctlogs"].map((manque) => {
    const r = { ...complete };
    delete r[manque];
    return r;
  });
  for (const racine of [null, undefined, 42, {}, { tlogs: "x" }, ...partielles]) {
    const r = await verifierBundleSigstore({
      bundle: await lire("semver-7.7.3.sigstore.json"),
      racine,
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, DEPASSEE);
    assert.equal(r.raison, "racine-illisible");
  }
});

test("une altération reste SIGNATURE_INVALIDE même si la racine est complète", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  b.dsseEnvelope.signatures[0].sig = alterer(b.dsseEnvelope.signatures[0].sig);
  const r = await refus(b, "complète");
  assert.notEqual(r.code, DEPASSEE);
});

test("le verdict d'un bundle valide ne dépend pas de l'horloge de la machine", async () => {
  const reel = Date.now;
  try {
    for (const instant of [0, 4102444800000]) {
      Date.now = () => instant;
      const r = await verifierBundleSigstore({
        bundle: await lire("exe-12.26.0.sigstore.json"),
        racine: await racineProduit(),
      });
      assert.equal(r.ok, true);
    }
  } finally {
    Date.now = reel;
  }
});

// --- Les lectures de l'identité et de l'énoncé, sur des entrées que la signature ne laisse pas fabriquer

const octets = (texte) => new TextEncoder().encode(texte);
const der = (texte) => Uint8Array.from([0x0c, texte.length, ...octets(texte)]);
const oid = (arcs, valeur) => ({ oid: { id: arcs }, value: valeur });
const FULCIO = (n) => [1, 3, 6, 1, 4, 1, 57264, 1, n];

test("certificatDeLIdentite : chaque champ vient de SON extension, en UTF8String DER", () => {
  const certificat = certificatDeLIdentite({
    subjectAlternativeName: "san",
    oids: [
      oid(FULCIO(8), der("emetteur")),
      oid(FULCIO(9), der("signer")),
      oid(FULCIO(11), der("runner")),
      oid(FULCIO(12), der("url")),
      oid(FULCIO(14), der("ref")),
      oid(FULCIO(15), der("42")),
    ],
  });
  assert.deepEqual(certificat, {
    emetteur: "emetteur",
    runner: "runner",
    urlDepot: "url",
    idDepot: "42",
    reference: "ref",
    san: "san",
    buildSignerUri: "signer",
  });
});

test("certificatDeLIdentite : extension absente, en double ou mal encodée : null, jamais une valeur devinée", () => {
  const vide = certificatDeLIdentite({});
  assert.deepEqual(Object.values(vide), [null, null, null, null, null, null, null]);
  const double = certificatDeLIdentite({
    oids: [oid(FULCIO(15), der("1")), oid(FULCIO(15), der("2"))],
  });
  assert.equal(double.idDepot, null, "deux occurrences : aucune n'est crue");
  const brute = certificatDeLIdentite({ oids: [oid(FULCIO(15), octets("123"))] });
  assert.equal(brute.idDepot, null, "valeur brute (extensions 1.1 à 1.7) : refusée pour 1.15");
  assert.ok(Object.isFrozen(vide));
});

test("sujetsDeLEnonce : un énoncé in-toto v1 à sujets seulement ; tout le reste rend null", () => {
  const enonce = (objet) => octets(JSON.stringify(objet));
  const bon = {
    _type: "https://in-toto.io/Statement/v1",
    subject: [{ name: "a", digest: { sha256: "ab" } }, { digest: { sha512: "cd" } }],
  };
  const sujets = sujetsDeLEnonce(enonce(bon));
  assert.deepEqual(JSON.parse(JSON.stringify(sujets)), [
    { nom: "a", digest: { sha256: "ab" } },
    { nom: null, digest: { sha512: "cd" } },
  ]);
  assert.ok(Object.isFrozen(sujets[0]) && Object.isFrozen(sujets[0].digest));
  assert.equal(
    sujetsDeLEnonce(enonce({ ...bon, _type: "https://in-toto.io/Statement/v0.1" })),
    null,
  );
  assert.equal(sujetsDeLEnonce(enonce({ ...bon, subject: [] })), null);
  assert.equal(sujetsDeLEnonce(enonce({ ...bon, subject: "x" })), null);
  assert.equal(sujetsDeLEnonce(enonce({ _type: bon._type })), null);
  assert.equal(sujetsDeLEnonce(enonce(null)), null);
  assert.equal(sujetsDeLEnonce(octets("pas du json")), null);
  assert.equal(sujetsDeLEnonce(Uint8Array.from([0xff, 0xfe])), null);
});

test("la bibliothèque est employée avec SCT, entrée Rekor et horodatage EXIGÉS, et sans politique", async () => {
  const vendu = await import("../../vendor/sigstore/verificateur-sigstore.mjs");
  const vus = [];
  class VerificateurEspion extends vendu.Verifier {
    constructor(matiere, options) {
      super(matiere, options);
      vus.push({ options, nombreDArguments: arguments.length });
    }

    verify(...arguments_) {
      vus.push({ nombreDArgumentsDeVerify: arguments_.length });
      return super.verify(...arguments_);
    }
  }
  const espion = { ...vendu, Verifier: VerificateurEspion };
  const r = await verifierBundleSigstore(
    { bundle: await lire("semver-7.7.3.sigstore.json"), racine: await racineProduit() },
    { vendu: espion },
  );
  assert.equal(r.ok, true);
  assert.deepEqual(vus[0], {
    options: { ctlogThreshold: 1, tlogThreshold: 1, timestampThreshold: 1 },
    nombreDArguments: 2,
  });
  assert.deepEqual(
    vus[1],
    { nombreDArgumentsDeVerify: 1 },
    "aucune politique n'est passée à verify",
  );
});

// --- `null` n'est pas « présent » : en JSON protobuf, il équivaut à un champ absent -----------------

test("raisonDeForme : une promesse ou une preuve d'inclusion `null` vaut ABSENTE", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  assert.equal(raisonDeForme(b), null, "témoin : le bundle réel est complet");
  for (const champ of ["inclusionPromise", "inclusionProof"]) {
    for (const valeur of [null, undefined, "x", 0, true, []]) {
      const alteree = structuredClone(b);
      alteree.verificationMaterial.tlogEntries[0][champ] = valeur;
      assert.equal(raisonDeForme(alteree), "preuve-de-journal-incomplete", `${champ} = ${valeur}`);
    }
  }
});

test("raisonDeForme : un certificat `null`, avec ou sans chaîne x509, n'est pas un certificat", async () => {
  const b = await lire("semver-7.7.3.sigstore.json");
  const nul = structuredClone(b);
  nul.verificationMaterial.certificate = null;
  assert.equal(raisonDeForme(nul), "materiel-de-cle-attendu-certificat");
  nul.verificationMaterial.x509CertificateChain = null;
  assert.equal(raisonDeForme(nul), "materiel-de-cle-attendu-certificat");
  assert.equal(raisonDeForme({}), "materiel-de-cle-attendu-certificat");
});

test("un bundle réel dont la promesse (ou la preuve) est `null` est refusé, avec ou sans cryptographie", async () => {
  for (const champ of ["inclusionPromise", "inclusionProof"]) {
    const b = await lire("semver-7.7.3.sigstore.json");
    b.verificationMaterial.tlogEntries[0][champ] = null;
    await refus(b, `${champ} null`);
  }
});
