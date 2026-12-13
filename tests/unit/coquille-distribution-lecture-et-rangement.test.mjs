/**
 * Ce que la distribution signée demande à la LECTURE du descripteur et au RANGEMENT (#347,
 * tranche 3 ; ADR 0059 §§ 2, 9, ADR 0046) :
 *  - la lecture rend les OCTETS exacts de `application.json` et le bundle `.sigstore.json` voisin, et
 *    l'objet est lu de ces mêmes octets — jamais d'une seconde requête (la signature couvre des
 *    octets, pas un objet) ; sans l'option, la lecture est celle d'avant, au geste près ;
 *  - le descripteur scellé garde le bundle et les octets signés, pour revérifier hors connexion ;
 *  - l'épinglage est un fichier scellé du magasin, que ni la rétention ni l'oubli du descripteur ne
 *    touchent.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { lireLeDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";
import { adresseDuBundle } from "../../src/coquille/distribution-du-demarrage.mjs";
import {
  lireLeDescripteurDuDemarrage,
  rangerLeDescripteur,
} from "../../src/coquille/hors-connexion.mjs";
import {
  EN_TETE_OCTETS,
  ETIQUETTE_DU_SCELLEMENT,
  MAGIE_DU_DESCRIPTEUR_SCELLE,
  ouvrirLeDescripteurScelle,
  sceller,
} from "../../src/coquille/descripteur-scelle.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { chainePrefixee, concatener } from "../../src/vm/format-chiffre/octets.mjs";
import { deriverCleDeScellementDuDescripteur } from "../../src/vm/derivation/cle-du-descripteur-scelle.mjs";
import {
  NOM_DE_L_EPINGLAGE_SCELLE,
  NOM_DU_DESCRIPTEUR_SCELLE,
  creerMagasinDArtefacts,
} from "../../src/vm/magasin-d-artefacts.mjs";
import { borneDansLeTemps } from "../../src/vm/magasin-opfs.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const IDENTIFIANT = "21282f363d444b525960676e757c838a";
const cle = () =>
  deriverCleDeScellementDuDescripteur({
    cleMaitresse: new Uint8Array(32).fill(1),
    identifiantVolume: IDENTIFIANT,
  });
const MANIFESTE_V86 = { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] };
const BUNDLE = { mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json", extra: [1, 2] };

// --- adresseDuBundle -----------------------------------------------------------------------------

test("le bundle est servi À CÔTÉ du descripteur : `<adresse>.sigstore.json`", () => {
  assert.equal(adresseDuBundle(), "/artifacts/application.json.sigstore.json");
  assert.equal(adresseDuBundle(""), "/artifacts/application.json.sigstore.json");
  assert.equal(
    adresseDuBundle("#ouvrir=ma-demo"),
    "/artifacts/ma-demo/application.json.sigstore.json",
  );
});

// --- lireLeDescripteur avec `distribution` ---------------------------------------------------------

const reponse = (corps, { ok = true, status = 200, type = "octets" } = {}) => ({
  ok,
  status,
  type: "basic",
  arrayBuffer: async () => new TextEncoder().encode(corps).buffer,
  json: async () => JSON.parse(corps),
  text: async () => corps,
  _type: type,
});

function recuperateur(routes) {
  const appels = [];
  const recuperer = async (adresse, options) => {
    appels.push({ adresse, options });
    const route = routes[adresse];
    if (route instanceof Error) throw route;
    return route ?? reponse("", { ok: false, status: 404 });
  };
  return { appels, recuperer };
}

test("sans l'option, la lecture est celle d'AVANT : une requête, `json()`, ni octets ni bundle", async () => {
  const corps = JSON.stringify(descripteurDEpreuve());
  const { appels, recuperer } = recuperateur({
    "/artifacts/application.json": { ...reponse(corps), arrayBuffer: undefined },
  });
  const lu = await lireLeDescripteur({ recuperer });
  assert.equal(lu.present, true);
  assert.equal(appels.length, 1);
  assert.equal("octets" in lu, false);
  assert.equal("bundle" in lu, false);
});

test("avec l'option : les octets exacts, l'objet lu de ces octets, et le bundle voisin", async () => {
  const corps = JSON.stringify(descripteurDEpreuve());
  const { appels, recuperer } = recuperateur({
    "/artifacts/application.json": { ...reponse(corps), json: undefined },
    "/artifacts/application.json.sigstore.json": reponse(JSON.stringify(BUNDLE)),
  });
  const lu = await lireLeDescripteur({ recuperer, distribution: true });
  assert.equal(lu.present, true);
  assert.deepEqual(lu.descripteur, descripteurDEpreuve());
  assert.equal(new TextDecoder().decode(lu.octets), corps);
  assert.ok(lu.octets instanceof Uint8Array);
  assert.deepEqual(lu.bundle, BUNDLE);
  assert.deepEqual(
    appels.map(({ adresse }) => adresse),
    ["/artifacts/application.json", "/artifacts/application.json.sigstore.json"],
  );
  for (const { options } of appels) {
    assert.deepEqual(options, { cache: "no-store", redirect: "manual" });
  }
});

test("avec l'option : un descripteur dont la forme est refusée n'appelle pas le bundle", async () => {
  const { appels, recuperer } = recuperateur({
    "/artifacts/application.json": reponse(JSON.stringify({ descripteurVersion: 99 })),
  });
  const lu = await lireLeDescripteur({ recuperer, distribution: true });
  assert.equal(lu.present, false);
  assert.equal(appels.length, 1);
});

test("avec l'option : octets non UTF-8 ou non JSON → « descripteur illisible »", async () => {
  for (const corps of ["pas du json", "{"]) {
    const { recuperer } = recuperateur({ "/artifacts/application.json": reponse(corps) });
    const lu = await lireLeDescripteur({ recuperer, distribution: true });
    assert.deepEqual(lu, { present: false, motif: "descripteur illisible" });
  }
  const invalide = {
    ok: true,
    status: 200,
    type: "basic",
    arrayBuffer: async () => Uint8Array.of(0xff, 0xfe, 0x7b).buffer,
  };
  const { recuperer } = recuperateur({ "/artifacts/application.json": invalide });
  assert.deepEqual(await lireLeDescripteur({ recuperer, distribution: true }), {
    present: false,
    motif: "descripteur illisible",
  });
});

test("avec l'option : un bundle absent, redirigé, en erreur, illisible ou injoignable vaut `null`", async () => {
  const corps = JSON.stringify(descripteurDEpreuve());
  const cas = [
    reponse("", { ok: false, status: 404 }),
    reponse("", { ok: false, status: 500 }),
    { ...reponse("{}"), type: "opaqueredirect", status: 0, ok: false },
    { ...reponse("{}"), status: 301, ok: false },
    reponse("pas du json"),
    reponse("[]"),
    reponse("null"),
    reponse('"texte"'),
    new TypeError("réseau"),
  ];
  for (const bundle of cas) {
    const { recuperer } = recuperateur({
      "/artifacts/application.json": reponse(corps),
      "/artifacts/application.json.sigstore.json": bundle,
    });
    const lu = await lireLeDescripteur({ recuperer, distribution: true });
    assert.equal(lu.present, true);
    assert.equal(lu.bundle, null);
  }
});

test("avec l'option, hors catalogue ou dans le catalogue : l'adresse du bundle suit celle du descripteur", async () => {
  const descripteur = descripteurDEpreuve();
  descripteur.prefixeDesArtefacts = "/artifacts/ma-demo/";
  const { appels, recuperer } = recuperateur({
    "/artifacts/ma-demo/application.json": reponse(JSON.stringify(descripteur)),
    "/artifacts/ma-demo/application.json.sigstore.json": reponse(JSON.stringify(BUNDLE)),
  });
  const lu = await lireLeDescripteur({
    recuperer,
    distribution: true,
    fragment: "#ouvrir=ma-demo",
  });
  assert.deepEqual(lu.bundle, BUNDLE);
  assert.equal(appels[1].adresse, "/artifacts/ma-demo/application.json.sigstore.json");
});

test("l'origine injoignable : le repli rend le rangé tel quel, sans appeler le bundle", async () => {
  const { appels, recuperer } = recuperateur({
    "/artifacts/application.json": new TypeError("hors ligne"),
  });
  const rendu = {
    present: true,
    descripteur: descripteurDEpreuve(),
    horsConnexion: { rangeLe: 1 },
  };
  const lu = await lireLeDescripteur({
    recuperer,
    distribution: true,
    repliHorsConnexion: async () => rendu,
  });
  assert.equal(lu, rendu);
  assert.equal(appels.length, 1);
});

// --- Le descripteur scellé garde la distribution ------------------------------------------------

const OCTETS_SIGNES = new TextEncoder().encode(JSON.stringify(descripteurDEpreuve()));

test("scellé AVEC la distribution : les octets signés et le bundle reviennent à l'ouverture", async () => {
  const octets = await sceller({
    descripteur: descripteurDEpreuve(),
    manifesteV86: MANIFESTE_V86,
    rangeLe: 1,
    cle: await cle(),
    distribution: { octets: OCTETS_SIGNES, bundle: BUNDLE },
  });
  const ouvert = await ouvrirLeDescripteurScelle({ octets, cle: await cle() });
  assert.deepEqual(ouvert.distribution.bundle, BUNDLE);
  assert.ok(ouvert.distribution.octets instanceof Uint8Array);
  assert.deepEqual([...ouvert.distribution.octets], [...OCTETS_SIGNES]);
});

test("scellé SANS distribution : aucun champ de plus — le format d'avant est intact", async () => {
  const octets = await sceller({
    descripteur: descripteurDEpreuve(),
    manifesteV86: MANIFESTE_V86,
    rangeLe: 1,
    cle: await cle(),
  });
  const longueur = new DataView(octets.buffer, octets.byteOffset).getUint32(16);
  const charge = JSON.parse(new TextDecoder().decode(octets.subarray(20, 20 + longueur)));
  assert.deepEqual(Object.keys(charge).sort(), ["descripteur", "manifesteV86"]);
  const ouvert = await ouvrirLeDescripteurScelle({ octets, cle: await cle() });
  assert.equal("distribution" in ouvert, false);
});

/** Un fichier scellé par le BON coffre, dont la charge est fabriquée à la main (sans les gardes de `sceller`). */
async function fabrique(charge) {
  const corps = new TextEncoder().encode(JSON.stringify(charge));
  const enTete = new Uint8Array(EN_TETE_OCTETS);
  enTete.set(new TextEncoder().encode(MAGIE_DU_DESCRIPTEUR_SCELLE), 0);
  new DataView(enTete.buffer).setBigUint64(8, 1n);
  new DataView(enTete.buffer).setUint32(16, corps.byteLength);
  const avant = concatener(enTete, corps);
  const sceau = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      await cle(),
      concatener(chainePrefixee(ETIQUETTE_DU_SCELLEMENT), avant),
    ),
  );
  return concatener(avant, sceau);
}

test("une distribution mal formée, même scellée par le bon coffre, est refusée : « contenu »", async () => {
  const b64 = Buffer.from(OCTETS_SIGNES).toString("base64");
  const mauvaises = [
    { octets: b64, bundle: null },
    { octets: b64, bundle: [] },
    { octets: b64, bundle: "texte" },
    { octets: b64 },
    { bundle: BUNDLE },
    { octets: "pas du base64 !", bundle: BUNDLE },
    { octets: 12, bundle: BUNDLE },
    { octets: "", bundle: BUNDLE },
    { octets: "AAAAA", bundle: BUNDLE },
    null,
    "texte",
    [],
  ];
  for (const distribution of mauvaises) {
    const octets = await fabrique({
      descripteur: descripteurDEpreuve(),
      manifesteV86: MANIFESTE_V86,
      distribution,
    });
    await assert.rejects(
      ouvrirLeDescripteurScelle({ octets, cle: await cle() }),
      { contexte: { raison: "contenu" } },
      JSON.stringify(distribution),
    );
  }
});

test("une distribution bien formée, fabriquée à la main, est admise (format de la charge : base64 + bundle)", async () => {
  const octets = await fabrique({
    descripteur: descripteurDEpreuve(),
    manifesteV86: MANIFESTE_V86,
    distribution: { octets: Buffer.from(OCTETS_SIGNES).toString("base64"), bundle: BUNDLE },
  });
  const ouvert = await ouvrirLeDescripteurScelle({ octets, cle: await cle() });
  assert.deepEqual([...ouvert.distribution.octets], [...OCTETS_SIGNES]);
});

test("`sceller` refuse une distribution mal formée plutôt que de la ranger", async () => {
  for (const distribution of [
    { octets: OCTETS_SIGNES, bundle: null },
    { octets: new Uint8Array(0), bundle: BUNDLE },
    { bundle: BUNDLE },
    "x",
  ]) {
    await assert.rejects(
      sceller({
        descripteur: descripteurDEpreuve(),
        manifesteV86: MANIFESTE_V86,
        rangeLe: 1,
        cle: await cle(),
        distribution,
      }),
      /distribution/,
    );
  }
});

test("rangerLeDescripteur transmet la distribution au scellé", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  const cleDuCoffre = await deriverCleDeScellementDuDescripteur({
    cleMaitresse: new Uint8Array(32).fill(1),
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
  });
  const resultat = await rangerLeDescripteur({
    magasin,
    cleDeVolume: async () => new Uint8Array(32).fill(1),
    descripteur: descripteurDEpreuve(),
    manifesteV86: MANIFESTE_V86,
    complet: true,
    distribution: { octets: OCTETS_SIGNES, bundle: BUNDLE },
  });
  assert.equal(resultat, "range");
  const ouvert = await ouvrirLeDescripteurScelle({
    octets: await magasin.lireLeDescripteurScelle(),
    cle: cleDuCoffre,
  });
  assert.deepEqual(ouvert.distribution.bundle, BUNDLE);
  assert.deepEqual([...ouvert.distribution.octets], [...OCTETS_SIGNES]);
});

// --- Le magasin : le fichier d'épinglage ---------------------------------------------------------

test("le magasin lit, écrit et oublie son fichier d'épinglage, sous un nom qui n'est pas le descripteur", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  assert.notEqual(NOM_DE_L_EPINGLAGE_SCELLE, NOM_DU_DESCRIPTEUR_SCELLE);
  assert.equal(await magasin.lireLEpinglageScelle(), null);
  assert.equal(await magasin.ecrireLEpinglageScelle(Uint8Array.of(1, 2, 3)), true);
  assert.deepEqual([...(await magasin.lireLEpinglageScelle())], [1, 2, 3]);
  assert.equal(await magasin.ecrireLEpinglageScelle(Uint8Array.of(4)), true);
  assert.deepEqual([...(await magasin.lireLEpinglageScelle())], [4]);
  assert.equal(
    [...primitives.fichiers.keys()].some((nom) => nom.endsWith(".partiel")),
    false,
  );
  assert.equal(
    await magasin.ecrireLEpinglageScelle(Uint8Array.of(9), { annule: true }),
    false,
    "jeton annulé : rien n'est écrit",
  );
  assert.deepEqual([...(await magasin.lireLEpinglageScelle())], [4]);
});

test("un fichier d'épinglage démesuré est rendu vide : il n'est pas un épinglage", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  primitives.fichiers.set(NOM_DE_L_EPINGLAGE_SCELLE, new Uint8Array(70_000));
  assert.equal((await magasin.lireLEpinglageScelle()).byteLength, 0);
});

test("la rétention ne purge PAS l'épinglage, et oublier le descripteur ne l'efface pas non plus", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await magasin.ecrireLEpinglageScelle(Uint8Array.of(1, 2, 3));
  await magasin.ecrireLeDescripteurScelle(Uint8Array.of(7));
  await magasin.purger([]);
  assert.deepEqual([...(await magasin.lireLEpinglageScelle())], [1, 2, 3]);
  assert.deepEqual([...(await magasin.lireLeDescripteurScelle())], [7]);
  await magasin.oublierLeDescripteurScelle();
  assert.equal(await magasin.lireLeDescripteurScelle(), null);
  assert.deepEqual([...(await magasin.lireLEpinglageScelle())], [1, 2, 3]);
});

test("l'épinglage est BORNÉ dans le temps : lent, la lecture et le rangement échouent (MAGASIN_LENT), jamais « non épinglé »", async () => {
  const eternel = () => new Promise(() => {});
  const lent = borneDansLeTemps(
    {
      lireLEpinglageScelle: eternel,
      ecrireLEpinglageScelle: eternel,
      lireLeDescripteurScelle: eternel,
    },
    5,
  );
  await assert.rejects(lent.lireLEpinglageScelle(), { code: "MAGASIN_LENT" });
  await assert.rejects(lent.ecrireLEpinglageScelle(Uint8Array.of(1)), { code: "MAGASIN_LENT" });
  const rapide = borneDansLeTemps(
    {
      lireLEpinglageScelle: async () => Uint8Array.of(7),
      ecrireLEpinglageScelle: async () => true,
    },
    1000,
  );
  assert.deepEqual([...(await rapide.lireLEpinglageScelle())], [7]);
  assert.equal(await rapide.ecrireLEpinglageScelle(Uint8Array.of(1)), true);
  const sans = borneDansLeTemps({}, 5);
  assert.equal("lireLEpinglageScelle" in sans, false);
});

test("des octets qui ne sont pas de l'UTF-8 valide ne sont jamais lus « au mieux » : descripteur illisible", async () => {
  const descripteur = descripteurDEpreuve();
  descripteur.note = "\ufffd";
  const brut = Buffer.from(JSON.stringify(descripteur));
  const place = brut.indexOf(Buffer.from("\ufffd"));
  const invalide = Buffer.concat([
    brut.subarray(0, place),
    Buffer.from([0xff]),
    brut.subarray(place + 3),
  ]);
  const { recuperer } = recuperateur({
    "/artifacts/application.json": {
      ok: true,
      status: 200,
      type: "basic",
      arrayBuffer: async () =>
        invalide.buffer.slice(invalide.byteOffset, invalide.byteOffset + invalide.length),
    },
  });
  assert.deepEqual(await lireLeDescripteur({ recuperer, distribution: true }), {
    present: false,
    motif: "descripteur illisible",
  });
});

test("la lecture du démarrage transmet `distribution` : octets et bundle sont lus", async () => {
  const corps = JSON.stringify(descripteurDEpreuve());
  const { appels, recuperer } = recuperateur({
    "/artifacts/application.json": { ...reponse(corps), json: undefined },
    "/artifacts/application.json.sigstore.json": reponse(JSON.stringify(BUNDLE)),
  });
  const lu = await lireLeDescripteurDuDemarrage({
    cleDeVolume: async () => new Uint8Array(32),
    recuperer,
    magasin: null,
    distribution: true,
  });
  assert.deepEqual(lu.bundle, BUNDLE);
  assert.equal(appels.length, 2);
  const sans = await lireLeDescripteurDuDemarrage({
    cleDeVolume: async () => new Uint8Array(32),
    recuperer: async () => reponse(corps),
    magasin: null,
  });
  assert.equal("bundle" in sans, false);
});
