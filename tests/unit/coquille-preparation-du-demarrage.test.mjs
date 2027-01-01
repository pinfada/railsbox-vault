/**
 * La PRÉPARATION du démarrage avec le repli hors connexion (#247, D1g) : l'ordre des refus avant tout
 * boot, le rangement du descripteur après l'acquisition, et le crochet qui précède l'intention.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  constaterPourLaPage,
  lireEtPreparer,
  lireLeDescripteurVerifie,
  rangementAvantLIntention,
  refusDeDemarrage,
  refusDeLArtefactAbsent,
} from "../../src/coquille/preparation-du-demarrage.mjs";
import {
  scellerEpinglageDeCreation,
  verifierDistributionPourCreation,
} from "../../src/coquille/creation-epinglage.mjs";
import { rangerLEpinglage } from "../../src/coquille/distribution-du-demarrage.mjs";
import {
  IDENTITE_REFERENCE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { verifierBundleSigstore } from "../../src/coquille/verificateur-sigstore.mjs";
import { declarerLesProjets } from "../../src/coquille/projets-proposes.mjs";
import {
  DEPOT,
  ID_DEPOT,
  RACINE,
  TAG,
  ADRESSES,
  relaisDEssai,
} from "./support-distribution-essai.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { reserveTientTout } from "../../src/vm/acquisition-des-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const MANIFESTE_V86 = { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] };
const luRange = () => ({
  present: true,
  descripteur: descripteurDEpreuve(),
  horsConnexion: { rangeLe: 42, manifesteV86: MANIFESTE_V86 },
});
const coffre = (version) => async () => ({
  app: { id: "railsbox-vault-reference", version, schema: "20260815120000" },
});
const preparer = ({ lu, lireManifeste }) => {
  const appels = [];
  return {
    appels,
    resultat: lireEtPreparer({
      cleDeVolume: async () => new Uint8Array(32),
      nom: "application",
      miseAJour: false,
      delaiMs: 1000,
      lire: async () => lu,
      lireManifeste: async (...args) => (appels.push(args), lireManifeste(...args)),
    }),
  };
};

test("un lien de distribution sur un coffre sans épinglage refuse avant le réseau ou le déphasage", async () => {
  const entrees = {
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    cleDeVolume: async () => new Uint8Array(32),
    nom: "application",
    lire: () => assert.fail("le refus précède la lecture du descripteur"),
    lireManifeste: () => assert.fail("le refus précède la lecture du volume"),
    distribution: { magasin: null },
  };
  const { rendu } = await lireEtPreparer(entrees);
  assert.equal(rendu.demarree, false);
  assert.equal(rendu.code, C.distributionNonSignee);

  for (const cleDeVolume of [entrees.cleDeVolume, undefined]) {
    const constat = await constaterPourLaPage({ ...entrees, cleDeVolume, magasin: null });
    assert.equal(constat.issue, "refus");
    assert.equal(constat.code, C.distributionNonSignee);
  }
});

test("injoignable sans rangé accepté : refus typé AVANT toute lecture du volume", async () => {
  const lu = { present: false, horsConnexion: true, code: C.horsLigneSansCopie, motif: "x" };
  const { appels, resultat } = preparer({ lu, lireManifeste: coffre("1.0.0") });
  const { rendu } = await resultat;
  assert.equal(rendu.demarree, false);
  assert.equal(rendu.code, C.horsLigneSansCopie);
  assert.equal(appels.length, 0, "le manifeste du volume n'est pas lu");
});

test("injoignable, rangé accepté, volume à la même version : le démarrage continue sur le rangé", async () => {
  const { resultat } = preparer({ lu: luRange(), lireManifeste: coffre("1.0.0") });
  const { lu, prepare, rendu } = await resultat;
  assert.equal(rendu, undefined);
  assert.equal(lu.horsConnexion.rangeLe, 42);
  assert.equal(prepare.descripteur.application.version, "1.0.0");
});

test("injoignable, rangé ANTÉRIEUR au volume : refus de l'ADR 0042, rien ne démarre", async () => {
  const { resultat } = preparer({ lu: luRange(), lireManifeste: coffre("1.1.0") });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.applicationAnterieure);
});

test("injoignable, rangé accepté, AUCUN volume : refus typé — installer demande la graine", async () => {
  const { resultat } = preparer({ lu: luRange(), lireManifeste: async () => null });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.horsLigneSansCoffre);
});

test("l'origine répond 500 : « sans application », jamais un code hors ligne", async () => {
  const lu = { present: false, motif: "aucun descripteur servi (500)" };
  const { resultat } = preparer({ lu, lireManifeste: async () => null });
  const { rendu } = await resultat;
  assert.deepEqual(rendu, { demarree: false, motif: "aucun descripteur servi (500)" });
});

test("refusDeDemarrage : un code, son message, la décision", () => {
  const refus = refusDeDemarrage(C.horsLigneSansCoffre, { dephasage: { issue: "refus" } });
  assert.equal(refus.demarree, false);
  assert.equal(refus.code, C.horsLigneSansCoffre);
  assert.match(refus.motif, /injoignable/);
  assert.deepEqual(refus.dephasage, { issue: "refus" });
});

test("refusDeLArtefactAbsent : le code hors ligne, et seulement lui", () => {
  assert.equal(
    refusDeLArtefactAbsent(Object.assign(new Error("x"), { code: C.horsLigneArtefactAbsent })),
    C.horsLigneArtefactAbsent,
  );
  for (const autre of [
    new Error("x"),
    Object.assign(new Error("x"), { code: "AUTRE" }),
    null,
    undefined,
  ]) {
    assert.equal(refusDeLArtefactAbsent(autre), null);
  }
});

// --- Le rangement avant l'intention ---------------------------------------------------------------

function rangement({ horsConnexion = null, magasin }) {
  return rangementAvantLIntention({
    horsConnexion,
    cleDeVolume: async () => new Uint8Array(32).fill(1),
    descripteur: descripteurDEpreuve(),
    runtime: { manifesteV86: MANIFESTE_V86 },
    magasin,
  });
}

test("en ligne, réserve complète : le descripteur est rangé", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await rangement({ magasin })({ reserveComplete: true });
  assert.ok(primitives.fichiers.has("descripteur.scelle"));
});

test("en ligne, réserve INCOMPLÈTE : rien n'est rangé et l'ancien est oublié", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await rangement({ magasin })({ reserveComplete: true });
  await rangement({ magasin })({ reserveComplete: false });
  assert.equal(primitives.fichiers.has("descripteur.scelle"), false);
});

test("hors connexion, rien n'est rangé : le descripteur vient du magasin", async () => {
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await rangement({ magasin, horsConnexion: { rangeLe: 1 } })({ reserveComplete: true });
  assert.equal(primitives.fichiers.size, 0);
  assert.equal(primitives.ecritures.length, 0);
});

// --- La réserve tient-elle tout ? -----------------------------------------------------------------

test("reserveTientTout : les cinq petits ET le rootfs ET le paquet, servis ou admis", () => {
  const tient = { complet: true };
  assert.equal(reserveTientTout(tient, { magasin: { rootfs: "admis", paquet: "servi" } }), true);
  assert.equal(
    reserveTientTout(tient, {
      magasin: { rootfs: "admis", paquet: "VAULT-ARTEFACTS-ADMISSION-REFUSEE" },
    }),
    false,
  );
  assert.equal(reserveTientTout(tient, { magasin: { rootfs: "absent", paquet: "servi" } }), false);
  assert.equal(
    reserveTientTout({ complet: false }, { magasin: { rootfs: "servi", paquet: "servi" } }),
    false,
  );
});

test("un lien en variante rouvre le coffre après le premier démarrage et l'expiration de la lecture", async (t) => {
  let temps = 0;
  t.mock.method(performance, "now", () => temps);
  const relais = relaisDEssai();
  t.mock.method(globalThis, "fetch", relais.recuperer);
  const fragment = `#ouvrir=github.com/${DEPOT.toUpperCase()}`;
  const cleDeVolume = async () => new Uint8Array(32).fill(5);
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });
  const creation = await verifierDistributionPourCreation({
    fragment,
    recuperer: relais.recuperer,
    racine: RACINE,
    origine: null,
    projets: declarerLesProjets([{ depot: DEPOT, idDepot: ID_DEPOT }]),
  });
  assert.equal(creation.ok, true);
  await scellerEpinglageDeCreation({ creation, magasin, cleDeVolume });
  const entrees = {
    fragment,
    cleDeVolume,
    nom: "application",
    miseAJour: false,
    delaiMs: 1000,
    distribution: { magasin, racine: RACINE },
    lireManifeste: async () => ({
      app: { id: "demo", version: "0.1.1", schema: "20261128130928" },
    }),
  };
  const premier = await lireEtPreparer(entrees);
  assert.equal(premier.rendu, undefined);
  assert.equal(premier.lu.descripteur.application.version, "0.1.1");
  temps = 60_001;
  relais.demandees.length = 0;
  const second = await lireEtPreparer(entrees);
  assert.equal(second.rendu, undefined);
  assert.equal(second.lu.descripteur.application.version, "0.1.1");
  assert.deepEqual(relais.demandees, ADRESSES);

  const autre = await lireEtPreparer({ ...entrees, fragment: "#ouvrir=github.com/acme/autre" });
  assert.equal(autre.rendu.demarree, false);
  assert.equal(relais.demandees.at(-1), "/distributions/github.com/acme/autre/latest.json");

  const mauvaiseEtiquette = await lireEtPreparer({
    ...entrees,
    fragment: `${fragment}&tag=v9.9.9`,
  });
  assert.equal(mauvaiseEtiquette.rendu.code, C.editeurInattendu);
  relais.demandees.length = 0;
  const bonneEtiquette = await lireEtPreparer({ ...entrees, fragment: `${fragment}&tag=${TAG}` });
  assert.equal(bonneEtiquette.rendu, undefined);
  assert.deepEqual(relais.demandees, ADRESSES.slice(1));

  const mauvaisNumero = await lireEtPreparer({
    ...entrees,
    distribution: {
      magasin,
      racine: RACINE,
      verifierBundle: async (options) => {
        const verdict = await verifierBundleSigstore(options);
        return { ...verdict, certificat: { ...verdict.certificat, idDepot: "1" } };
      },
    },
  });
  assert.equal(mauvaisNumero.rendu.code, C.editeurInattendu);
});

test("un nom épinglé avec des majuscules est relu depuis un lien en minuscules", async () => {
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });
  const cleDeVolume = async () => new Uint8Array(32).fill(5);
  await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: {
      ...IDENTITE_REFERENCE,
      depot: "Acme-K/Home_HQ",
      workflow: WORKFLOW_APPLICATION_TIERCE,
    },
    plancherSigne: "1.0.0",
  });
  let fragmentLu;
  const resultat = await lireLeDescripteurVerifie({
    magasin,
    cleDeVolume,
    fragment: "#ouvrir=github.com/acme-k/home_hq&tag=v1.0.0",
    lire: async ({ fragment }) => {
      fragmentLu = fragment;
      return { present: false };
    },
  });
  assert.equal(resultat.refus, undefined);
  assert.equal(fragmentLu, "#ouvrir=github.com/Acme-K/Home_HQ&tag=v1.0.0");
});
