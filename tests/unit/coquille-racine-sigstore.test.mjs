/**
 * Pourquoi une vérification Sigstore a échoué : racine en retard ou signature fausse (#347,
 * ADR 0059 § 7), et la lecture DER minimale qui sert ce classement et le substitut de `node:crypto`.
 *
 * Les épreuves du verdict complet sont dans `coquille-verificateur-sigstore.test.mjs` (vrais
 * bundles). Celles-ci tiennent les BORDS de lecture : un certificat sans SCT, un DER tronqué, un
 * bundle sans horodatage ne se lisent jamais comme « la racine est en retard ».
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  enfants,
  lireChaineUtf8,
  lireOID,
  lireTLV,
  TAG_OCTET_STRING,
  TAG_OID,
  TAG_SEQUENCE,
} from "../../src/coquille/der-sigstore.mjs";
import {
  RAISONS_DE_RACINE,
  certificatDuBundle,
  idsDeJournauxDuSCT,
  instantsDeRekor,
  journauxCTDuCertificat,
  raisonDeRacineDepassee,
} from "../../src/coquille/racine-sigstore.mjs";

const lire = async (url) => JSON.parse(await readFile(new URL(url, import.meta.url), "utf8"));
const bundle = () => lire("../fixtures/sigstore/semver-7.7.3.sigstore.json");
const racine = () => lire("../../vendor/sigstore/trusted_root.json");

// --- DER ----------------------------------------------------------------------------------------

test("lireTLV : forme courte, forme longue, et tout ce qui n'est pas du DER borné lève", () => {
  assert.deepEqual(lireTLV(Uint8Array.from([0x04, 0x02, 0xaa, 0xbb]), 0), {
    tag: 0x04,
    debutContenu: 2,
    fin: 4,
  });
  const longue = Uint8Array.from([0x04, 0x81, 0x80, ...new Array(128).fill(7)]);
  assert.deepEqual(lireTLV(longue, 0), { tag: 0x04, debutContenu: 3, fin: 131 });
  const deuxOctets = Uint8Array.from([0x04, 0x82, 0x01, 0x00, ...new Array(256).fill(7)]);
  assert.equal(lireTLV(deuxOctets, 0).fin, 260);
  assert.throws(() => lireTLV(Uint8Array.from([0x04]), 0), /tronqué/);
  assert.throws(() => lireTLV(Uint8Array.from([0x04, 0x05, 1]), 0), /tronqué/);
  assert.throws(() => lireTLV(Uint8Array.from([0x04, 0x80]), 0), /longueur/);
  assert.throws(() => lireTLV(Uint8Array.from([0x04, 0x85, 1, 2, 3, 4, 5]), 0), /longueur/);
  assert.throws(() => lireTLV(Uint8Array.from([0x04, 0x82, 0x01]), 0), /longueur/);
});

test("enfants : les TLV d'une SEQUENCE dans l'ordre ; un enfant qui déborde lève", () => {
  const sequence = Uint8Array.from([0x30, 0x07, 0x02, 0x01, 0x05, 0x04, 0x02, 0xaa, 0xbb]);
  const racineTlv = lireTLV(sequence, 0);
  assert.equal(racineTlv.tag, TAG_SEQUENCE);
  assert.deepEqual(
    enfants(sequence, racineTlv).map((t) => t.tag),
    [0x02, TAG_OCTET_STRING],
  );
  const mauvaise = Uint8Array.from([0x30, 0x04, 0x02, 0x01, 0x05, 0x04]);
  assert.throws(() => enfants(mauvaise, lireTLV(mauvaise, 0)));
});

test("lireOID : arcs simples et multi-octets ; un OID vide lève", () => {
  const octets = Uint8Array.from([0x06, 0x03, 0x55, 0x1d, 0x0f]); // 2.5.29.15
  assert.equal(lireOID(octets, lireTLV(octets, 0)), "2.5.29.15");
  const fulcio = Uint8Array.from([
    0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, 0x09,
  ]);
  assert.equal(lireOID(fulcio, lireTLV(fulcio, 0)), "1.3.6.1.4.1.57264.1.9");
  const vide = Uint8Array.from([0x06, 0x00]);
  assert.throws(() => lireOID(vide, lireTLV(vide, 0)), /vide/);
  assert.equal(TAG_OID, 0x06);
});

test("lireOID : un arc tronqué, non minimal ou démesuré lève ; le premier arc multi-octets se décode", () => {
  const oid = (...contenu) => Uint8Array.from([0x06, contenu.length, ...contenu]);
  const lire = (octets) => lireOID(octets, lireTLV(octets, 0));
  assert.throws(
    () => lire(oid(0x55, 0x1d, 0x8f)),
    /tronqué/,
    "bit de continuation sur le dernier octet",
  );
  assert.throws(() => lire(oid(0x80)), /tronqué/);
  assert.throws(() => lire(oid(0x55, 0x80, 0x01)), /non minimal/, "0x80 en tête d'arc");
  assert.throws(() => lire(oid(0x80, 0x01)), /non minimal/, "0x80 en tête du premier arc");
  assert.throws(() => lire(oid(0x2a, 0x90, 0x80, 0x80, 0x80, 0x00)), /démesuré/, "2³²");
  assert.equal(lire(oid(0x2a, 0x8f, 0xff, 0xff, 0xff, 0x7f)), "1.2.4294967295", "2³² − 1 passe");
  assert.equal(lire(oid(0x2a, 0x86, 0x48)), "1.2.840");
  // premier sous-identifiant multi-octets : 2.999 = 80 + 999 = 1079 = 0x88 0x37
  assert.equal(lire(oid(0x88, 0x37)), "2.999");
  assert.equal(lire(oid(0x78)), "2.40", "120 = 2.40, et non un arc « 3.0 »");
  assert.equal(lire(oid(0x27)), "0.39");
  assert.equal(lire(oid(0x28)), "1.0");
  assert.equal(lire(oid(0x4f)), "1.39");
  assert.equal(lire(oid(0x50)), "2.0");
});

test("lireChaineUtf8 : UTF8String exacte seulement ; tout le reste rend null", () => {
  const texte = new TextEncoder().encode("github-hosted");
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, texte.length, ...texte])), "github-hosted");
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, 0x00])), "");
  const accent = new TextEncoder().encode("é");
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, accent.length, ...accent])), "é");
  assert.equal(
    lireChaineUtf8(Uint8Array.from([0x13, 0x01, 0x61])),
    null,
    "PrintableString : refusée",
  );
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, 0x01, 0x61, 0x62])), null, "octets en trop");
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, 0x05, 0x61])), null, "tronquée");
  assert.equal(lireChaineUtf8(Uint8Array.from([0x0c, 0x01, 0xff])), null, "UTF-8 invalide");
  assert.equal(lireChaineUtf8(new Uint8Array(0)), null);
  assert.equal(
    lireChaineUtf8(new TextEncoder().encode("https://token.actions.githubusercontent.com")),
    null,
    "valeur brute (extensions 1.1 à 1.7)",
  );
});

// --- Lecture du bundle --------------------------------------------------------------------------

test("instantsDeRekor : les entrées datées seulement, en millisecondes", async () => {
  const b = await bundle();
  assert.deepEqual(instantsDeRekor(b), [
    Number(b.verificationMaterial.tlogEntries[0].integratedTime) * 1000,
  ]);
  for (const mauvais of [
    undefined,
    null,
    {},
    { verificationMaterial: {} },
    { verificationMaterial: { tlogEntries: "x" } },
  ]) {
    assert.deepEqual(instantsDeRekor(mauvais), []);
  }
  const sans = {
    verificationMaterial: {
      tlogEntries: [{ integratedTime: "0" }, { integratedTime: "x" }, null, {}],
    },
  };
  assert.deepEqual(instantsDeRekor(sans), []);
});

test("certificatDuBundle : v0.3 (certificate) et v0.2 (chaîne x509), sinon null", async () => {
  const b = await bundle();
  const der = certificatDuBundle(b);
  assert.ok(der instanceof Uint8Array && der.length > 300);
  const v2 = {
    verificationMaterial: {
      x509CertificateChain: { certificates: [b.verificationMaterial.certificate] },
    },
  };
  assert.deepEqual(certificatDuBundle(v2), der);
  for (const mauvais of [undefined, {}, { verificationMaterial: { publicKey: {} } }]) {
    assert.equal(certificatDuBundle(mauvais), null);
  }
  assert.equal(
    certificatDuBundle({ verificationMaterial: { certificate: { rawBytes: "***" } } }),
    null,
  );
});

test("journauxCTDuCertificat : l'identifiant du journal du SCT, base64 ; DER illisible ou sans SCT : aucun", async () => {
  const b = await bundle();
  const ids = journauxCTDuCertificat(certificatDuBundle(b));
  const connus = (await racine()).ctlogs.map((j) => j.logId.keyId);
  assert.equal(ids.length, 1);
  assert.ok(connus.includes(ids[0]), "le journal du SCT est celui de la racine");
  assert.deepEqual(journauxCTDuCertificat(Uint8Array.from([1, 2, 3])), []);
  assert.deepEqual(journauxCTDuCertificat(new Uint8Array(0)), []);
  // Le certificat de la racine Fulcio n'a pas de SCT.
  const [ac] = (await racine()).certificateAuthorities;
  const sansSct = Uint8Array.from(atob(ac.certChain.certificates[0].rawBytes), (c) =>
    c.charCodeAt(0),
  );
  assert.deepEqual(journauxCTDuCertificat(sansSct), []);
});

// --- Le classement ------------------------------------------------------------------------------

test("raisonDeRacineDepassee : null pour une racine complète, et pour tout ce qui n'a pas d'instant", async () => {
  assert.equal(raisonDeRacineDepassee({ racine: await racine(), bundle: await bundle() }), null);
  assert.equal(
    raisonDeRacineDepassee({ racine: await racine(), bundle: {} }),
    null,
    "sans entrée datée",
  );
  assert.equal(raisonDeRacineDepassee({ racine: null, bundle: await bundle() }), null);
  assert.equal(raisonDeRacineDepassee({ racine: 42, bundle: await bundle() }), null);
});

test("raisonDeRacineDepassee : AC, Rekor, CT, dans cet ordre ; bornes de validité incluses", async () => {
  const b = await bundle();
  const T = Number(b.verificationMaterial.tlogEntries[0].integratedTime) * 1000;
  const iso = (ms) => new Date(ms).toISOString();

  const r1 = await racine();
  r1.certificateAuthorities = "x";
  assert.equal(raisonDeRacineDepassee({ racine: r1, bundle: b }), RAISONS_DE_RACINE.autorite);

  const bornes = await racine();
  for (const ac of bornes.certificateAuthorities) ac.validFor = { start: iso(T), end: iso(T) };
  assert.equal(raisonDeRacineDepassee({ racine: bornes, bundle: b }), null, "début et fin INCLUS");
  for (const ac of bornes.certificateAuthorities)
    ac.validFor = { start: iso(T + 1), end: iso(T + 2) };
  assert.equal(raisonDeRacineDepassee({ racine: bornes, bundle: b }), RAISONS_DE_RACINE.autorite);
  for (const ac of bornes.certificateAuthorities)
    ac.validFor = { start: iso(T - 2), end: iso(T - 1) };
  assert.equal(raisonDeRacineDepassee({ racine: bornes, bundle: b }), RAISONS_DE_RACINE.autorite);
  for (const ac of bornes.certificateAuthorities) ac.validFor = { start: "pas une date" };
  assert.equal(raisonDeRacineDepassee({ racine: bornes, bundle: b }), RAISONS_DE_RACINE.autorite);
  for (const ac of bornes.certificateAuthorities)
    ac.validFor = { start: iso(T - 1), end: "pas une date" };
  assert.equal(raisonDeRacineDepassee({ racine: bornes, bundle: b }), RAISONS_DE_RACINE.autorite);

  const r2 = await racine();
  r2.tlogs = [];
  r2.ctlogs = [];
  assert.equal(
    raisonDeRacineDepassee({ racine: r2, bundle: b }),
    RAISONS_DE_RACINE.journalDeTransparence,
    "Rekor avant CT",
  );

  const r3 = await racine();
  r3.ctlogs = [];
  assert.equal(raisonDeRacineDepassee({ racine: r3, bundle: b }), RAISONS_DE_RACINE.journalCT);
  r3.ctlogs = null;
  assert.equal(raisonDeRacineDepassee({ racine: r3, bundle: b }), RAISONS_DE_RACINE.journalCT);
  const r4 = await racine();
  r4.tlogs = null;
  assert.equal(
    raisonDeRacineDepassee({ racine: r4, bundle: b }),
    RAISONS_DE_RACINE.journalDeTransparence,
  );
});

test("raisonDeRacineDepassee : un bundle sans certificat lisible ne met pas la racine en cause côté CT", async () => {
  const b = await bundle();
  delete b.verificationMaterial.certificate;
  assert.equal(raisonDeRacineDepassee({ racine: await racine(), bundle: b }), null);
});

test("raisonDeRacineDepassee : un seul journal connu parmi les entrées suffit ; un journal inconnu seul, non", async () => {
  const b = await bundle();
  const [entree] = b.verificationMaterial.tlogEntries;
  b.verificationMaterial.tlogEntries = [{ ...entree, logId: { keyId: "AAAA" } }, entree];
  assert.equal(raisonDeRacineDepassee({ racine: await racine(), bundle: b }), null);
  b.verificationMaterial.tlogEntries = [{ ...entree, logId: { keyId: "AAAA" } }];
  assert.equal(
    raisonDeRacineDepassee({ racine: await racine(), bundle: b }),
    RAISONS_DE_RACINE.journalDeTransparence,
  );
});

test("raisonDeRacineDepassee : l'instant pris est le PLUS ANCIEN des entrées Rekor", async () => {
  const b = await bundle();
  const [entree] = b.verificationMaterial.tlogEntries;
  const T = Number(entree.integratedTime);
  b.verificationMaterial.tlogEntries = [entree, { ...entree, integratedTime: String(T + 86_400) }];
  const r = await racine();
  for (const ac of r.certificateAuthorities) {
    ac.validFor = {
      start: new Date(T * 1000).toISOString(),
      end: new Date(T * 1000 + 1000).toISOString(),
    };
  }
  assert.equal(raisonDeRacineDepassee({ racine: r, bundle: b }), null);
});

test("idsDeJournauxDuSCT : un SCT trop court pour porter un identifiant de 32 octets n'en livre aucun", () => {
  const sct = (taille) => [0, taille, ...new Array(taille).fill(7)];
  const liste = (...scts) => {
    const corps = scts.flat();
    return [0, corps.length, ...corps];
  };
  const enveloppe = (octets) => Uint8Array.from([0x04, octets.length, ...octets]);
  const complet = idsDeJournauxDuSCT(enveloppe(liste(sct(33)))); // version + 32 octets
  assert.equal(complet.length, 1);
  assert.equal(atob(complet[0]).length, 32);
  // 10 octets : lire 32 octets d'identifiant déborderait sur ce qui suit (ici, un second SCT).
  assert.deepEqual(idsDeJournauxDuSCT(enveloppe(liste(sct(10), sct(40)))), []);
  assert.deepEqual(idsDeJournauxDuSCT(enveloppe(liste(sct(60), sct(60)))).length, 2);
  // un SCT qui déclare plus d'octets qu'il n'en reste n'est pas lu
  assert.deepEqual(idsDeJournauxDuSCT(enveloppe([0, 40, 0, 200, ...new Array(36).fill(1)])), []);
  // pas un OCTET STRING intérieur
  assert.deepEqual(idsDeJournauxDuSCT(Uint8Array.from([0x02, 0x01, 0x00])), []);
});
