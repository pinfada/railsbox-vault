/**
 * La liste PUBLIÉE des projets proposés (#621) : la création l'emploie sans qu'on la lui passe, et un coffre
 * déjà créé ne la consulte jamais.
 *
 * La liste publiée est vide aujourd'hui. Un crochet de chargement y met donc un projet, ici seulement : notre
 * dépôt d'essai, sous un MAUVAIS numéro. Tout module du produit qui lirait la liste verrait ce numéro-là.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { ADRESSES, DEPOT, ID_DEPOT, RACINE, relaisDEssai } from "./support-distribution-essai.mjs";

const NUMERO_PUBLIE = "1";
const LISTE_PUBLIEE = /(PROJETS_PROPOSES = declarerLesProjets\()\[[^\]]*\]/;

registerHooks({
  load(url, contexte, suivant) {
    const charge = suivant(url, contexte);
    if (!url.endsWith("/src/coquille/projets-proposes.mjs")) return charge;
    const entrees = JSON.stringify([{ depot: DEPOT, idDepot: NUMERO_PUBLIE }]);
    const source = String(charge.source).replace(LISTE_PUBLIEE, `$1${entrees}`);
    return { ...charge, source };
  },
});

const { PROJETS_PROPOSES } = await import("../../src/coquille/projets-proposes.mjs");
const { scellerEpinglageDeCreation, verifierDistributionPourCreation } =
  await import("../../src/coquille/creation-epinglage.mjs");
const { lireLeDescripteur } = await import("../../src/coquille/descripteur-applicatif.mjs");
const { lireLEtatDEpinglage } = await import("../../src/coquille/distribution-du-demarrage.mjs");
const { lireLeDescripteurVerifie } =
  await import("../../src/coquille/preparation-du-demarrage.mjs");
const { CODES_REFUS_COQUILLE: C } = await import("../../src/coquille/refus-de-coquille.mjs");
const { verifierBundleSigstore } = await import("../../src/coquille/verificateur-sigstore.mjs");
const { creerMagasinDArtefacts } = await import("../../src/vm/magasin-d-artefacts.mjs");
const { primitivesEnMemoire } = await import("./magasin-en-memoire.mjs");

const LIEN = `#ouvrir=github.com/${DEPOT}`;
const cleDeVolume = async () => new Uint8Array(32).fill(5);
const creer = (options = {}) =>
  verifierDistributionPourCreation({
    fragment: LIEN,
    recuperer: relaisDEssai().recuperer,
    racine: RACINE,
    origine: null,
    ...options,
  });

test("la création emploie la liste publiée quand rien ne lui est passé", async () => {
  assert.deepEqual(PROJETS_PROPOSES, [{ depot: DEPOT, idDepot: NUMERO_PUBLIE }]);
  const creation = await creer();
  assert.equal(creation.code, C.editeurInattendu);
  assert.equal(creation.raison, "idDepot");
});

test("un coffre déjà créé garde son épinglage, même si la liste publiée dit un autre numéro", async (t) => {
  // Le coffre est né avant l'entrée du projet dans la liste : son numéro vient de la signature.
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  const creation = await creer({ projets: [] });
  await scellerEpinglageDeCreation({ creation, magasin, cleDeVolume });
  const avant = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.equal(avant.epinglage.idDepot, ID_DEPOT);

  const rouvrir = async (fragment, verifierBundle) => {
    const relais = relaisDEssai();
    const resultat = await lireLeDescripteurVerifie({
      cleDeVolume,
      magasin,
      fragment,
      lire: (entrees) =>
        lireLeDescripteur({ ...entrees, recuperer: relais.recuperer, origine: null }),
      persister: true,
      distribution: { racine: RACINE, verifierBundle },
    });
    assert.deepEqual(relais.demandees, ADRESSES);
    return resultat;
  };
  for (const [nom, fragment] of [
    ["sans lien", ""],
    ["par le lien direct", LIEN],
  ]) {
    await t.test(`il s'ouvre ${nom}`, async () => {
      const { refus, lu } = await rouvrir(fragment);
      assert.equal(refus, undefined);
      assert.equal(lu.descripteur.application.version, "0.1.1");
    });
    await t.test(`il refuse le numéro de la liste ${nom}`, async () => {
      const { refus } = await rouvrir(fragment, async (entrees) => {
        const verdict = await verifierBundleSigstore(entrees);
        return { ...verdict, certificat: { ...verdict.certificat, idDepot: NUMERO_PUBLIE } };
      });
      assert.equal(refus, C.editeurInattendu);
    });
  }
  assert.deepEqual(await lireLEtatDEpinglage({ magasin, cleDeVolume }), avant);
});
