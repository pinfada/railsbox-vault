/**
 * Le Worker de confiance ne démarre que l'application POUR LAQUELLE la page a préparé l'adresse applicative
 * (#603, ADR 0068) : ce que l'adresse sert a pu changer entre les deux.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { refusSansPreparation } from "../../src/coquille/application-de-reference.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";

const juger = (applicationPreparee, identite) =>
  refusSansPreparation({
    applicationPreparee,
    nom: "application",
    cleDeVolume: async () => new Uint8Array(32),
    prepare: { descripteur: { application: { id: "a" } }, dephasage: null },
    lireLIdentite: async ({ servie }) => {
      assert.deepEqual(servie, { id: "a" });
      return { identite, installee: false };
    },
  });

test("l'application préparée est celle qui démarre : aucun refus", async () => {
  assert.equal(await juger("app:a", "app:a"), null);
});

test("une AUTRE application, ou aucune : refus typé, rien ne démarre", async () => {
  for (const [preparee, identite] of [
    ["app:b", "app:a"],
    [null, "app:a"],
    [null, null],
  ]) {
    const refus = await juger(preparee, identite);
    assert.equal(refus.demarree, false);
    assert.equal(refus.code, C.stockageApplicatifNonVide);
  }
});

test("un banc SANS page ne passe rien : il n'a pas d'adresse applicative à préparer", async () => {
  assert.equal(await juger(undefined, "app:a"), null);
});
