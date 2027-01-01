// LE VIDAGE AVANT LA NAISSANCE D'UN COFFRE (#603, ADR 0069), côté Worker.
//
// Le module du déverrouillage est chargé tel qu'il est servi, sur le magasin en mémoire. Le navigateur,
// lui, est mesuré par `tests/browser/coquille-stockage-applicatif.spec.mjs`. La restauration est éprouvée
// dans `coquille-portabilite-du-worker.test.mjs`.

import assert from "node:assert/strict";
import test from "node:test";

import { TYPES_PRIVILEGIES } from "../../src/coquille/contrat-de-messages.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { creerLeVidageAvantNaissance } from "../../src/coquille/vidage-avant-naissance.mjs";
import {
  ETATS_DU_VOLUME,
  fermerLesBancs,
  messageDeCode,
  messageDePhrase,
  workerDeverrouillage,
} from "./support-worker-deverrouillage.mjs";

test.afterEach(fermerLesBancs);

const ENVELOPPE = "coquille.cles";
const VOLUME = "coquille";
const NON_VIDE = { code: CODES_REFUS_COQUILLE.stockageApplicatifNonVide };
const rendu = (vide, motif) => ({
  type: TYPES_PRIVILEGIES.vidageRendu,
  message: { vide, motif },
});

test("CRÉER vide sous le verrou, avant la première écriture ; rouvrir ne vide jamais", async () => {
  const vidages = [];
  const w = await workerDeverrouillage({
    vider: async (correlation) => {
      const ecrite = (await w.banc.stat(ENVELOPPE)).present;
      vidages.push({ correlation, ecrite, verrou: w.banc.store.isOpen(VOLUME) });
    },
  });
  const message = await messageDePhrase();
  await w.deverrouiller(message, "c7");
  assert.deepEqual(vidages, [{ correlation: "c7", ecrite: false, verrou: true }]);
  assert.equal(w.interne.etat, ETATS_DU_VOLUME.ouvert);
  await w.deverrouiller(message, "c8");
  assert.equal(vidages.length, 1, "un coffre présent ne fait rien vider");
});

test("un vidage manqué ne laisse aucun coffre, rend le verrou, et un nouvel essai marche", async () => {
  let vide = false;
  const w = await workerDeverrouillage({
    vider: async () => {
      if (!vide) throw Object.assign(new Error("non vide"), NON_VIDE);
    },
  });
  const message = await messageDePhrase();
  await assert.rejects(w.deverrouiller(message), NON_VIDE);
  assert.equal((await w.banc.stat(ENVELOPPE)).present, false);
  assert.equal(w.banc.store.isOpen(VOLUME), false);
  assert.equal(w.interne.etat, ETATS_DU_VOLUME.verrouille);
  vide = true;
  await w.deverrouiller(message);
  assert.equal(w.interne.etat, ETATS_DU_VOLUME.ouvert);
});

test("un geste REFUSÉ ne vide rien : un code sans coffre, une place prise pendant l'attente", async () => {
  const jamais = () => assert.fail("un geste refusé a fait vider");
  const seul = await workerDeverrouillage({ vider: jamais });
  await assert.rejects(seul.deverrouiller(await messageDeCode()), {
    code: CODES_REFUS_COQUILLE.recuperation,
  });

  const second = await workerDeverrouillage({ vider: jamais });
  const retenue = second.retenir(VOLUME);
  const geste = second.deverrouiller(await messageDePhrase());
  await retenue.atteint;
  await second.banc.ecrire(ENVELOPPE, new Uint8Array([1]));
  retenue.relacher();
  await assert.rejects(geste);
});

test("seul un `true` franc laisse écrire ; le reste est un refus typé", async () => {
  const demandes = [];
  const vidage = creerLeVidageAvantNaissance((type) => demandes.push(type));
  for (const vide of [false, 1, "true", undefined]) {
    const attente = vidage.demander();
    assert.equal(vidage.recevoir(rendu(vide)), true);
    await assert.rejects(attente, NON_VIDE);
  }
  // Le site n'a pas servi la réponse qui efface : un autre code, parce que la conduite est autre.
  const nonServi = vidage.demander();
  vidage.recevoir(rendu(false, "effacement-refuse"));
  await assert.rejects(nonServi, { code: CODES_REFUS_COQUILLE.effacementNonServi });
  const attente = vidage.demander();
  assert.equal(vidage.recevoir({ type: TYPES_PRIVILEGIES.etat, message: {} }), false);
  vidage.recevoir(rendu(true));
  await attente;
  assert.deepEqual(new Set(demandes), new Set([TYPES_PRIVILEGIES.vidageDemande]));
  // Une réponse que personne n'attend ne dénoue rien, et n'est pas transmise à la file.
  assert.equal(vidage.recevoir(rendu(true)), true);
});
