// Le BANDEAU d'une version refusée (#563, ADR 0059 § 3) : il dit le refus, il nomme la version installée
// quand elle sert, il ne promet rien quand elle ne démarre pas, et il ne dit jamais « à jour ».

import assert from "node:assert/strict";
import test from "node:test";

import { texteDeDemarrage } from "../../src/coquille/accueil-de-la-mise-a-jour.mjs";
import { texteDeLaVersionRefusee } from "../../src/coquille/bandeau-de-version-refusee.mjs";
import { conduiteHumaine } from "../../src/coquille/conduites-du-parcours.mjs";
import {
  CODES_REFUS_COQUILLE as C,
  messageDeRefus,
} from "../../src/coquille/refus-de-coquille.mjs";
import { MESSAGES } from "../../src/coquille/textes-du-parcours.mjs";

const RANGE_LE = Date.UTC(2026, 11, 12, 12);
const refusee = (autres = {}) => ({
  code: C.distributionNonSignee,
  version: "1.1.0",
  rangeLe: RANGE_LE,
  ...autres,
});
const dit = (rapport) => texteDeLaVersionRefusee(rapport, { fuseau: "UTC" });
const UTILISEE = " Vous gardez la version déjà installée : 1.1.0, vérifiée le 12 décembre 2026.";

const CODES = [
  [C.distributionNonSignee, /pas signée par l'éditeur/],
  [C.editeurInattendu, /l'éditeur ou le numéro de version n'est pas celui attendu/],
  [C.racineDeConfianceDepassee, /ne peut pas vérifier/],
  [C.applicationAnterieure, /son éditeur a retirée/],
];

for (const [code, motif] of CODES) {
  test(`${code} : le refus, « pas installée », puis la version qui sert`, () => {
    const distributionRefusee = refusee({ code });
    for (const rapport of [
      { dephasage: { issue: "ouvrir", distributionRefusee } },
      { application: { demarree: true, distributionRefusee }, dephasage: null },
    ]) {
      const texte = dit(rapport);
      assert.match(texte, motif);
      assert.match(texte, /Elle n'est pas installée\./);
      assert.ok(texte.endsWith(UTILISEE), texte);
      assert.doesNotMatch(texte, /à jour/i);
    }
  });
}

test("rien n'est refusé : le bandeau est vide", () => {
  for (const rapport of [
    null,
    {},
    { dephasage: { issue: "ouvrir", distributionRefusee: null } },
    { application: { demarree: true }, dephasage: { issue: "ouvrir" } },
  ]) {
    assert.equal(dit(rapport), "");
  }
});

test("l'application DÉMARRÉE fait foi : un constat plus ancien ne laisse pas de bandeau", () => {
  const dephasage = { issue: "ouvrir", distributionRefusee: refusee() };
  assert.equal(dit({ application: { demarree: true, distributionRefusee: null }, dephasage }), "");
});

test("démarrage échoué ou mise à jour à reprendre : le refus est dit, aucune version n'est promise", () => {
  for (const rapport of [
    {
      application: { demarree: false },
      dephasage: { issue: "ouvrir", distributionRefusee: refusee() },
    },
    { dephasage: { issue: "mettre-a-jour", distributionRefusee: refusee() } },
    { dephasage: { issue: "refus", distributionRefusee: refusee() } },
    { dephasage: { issue: "ouvrir", distributionRefusee: refusee({ version: null }) } },
  ]) {
    const texte = dit(rapport);
    assert.match(texte, /Elle n'est pas installée\.$/);
  }
});

test("une date illisible est tue, la version reste dite", () => {
  const distributionRefusee = refusee({ rangeLe: null });
  assert.match(
    dit({ dephasage: { issue: "ouvrir", distributionRefusee } }),
    /version déjà installée : 1\.1\.0\.$/,
  );
});

test("un code inconnu dit le refus le plus général, jamais un code brut", () => {
  const texte = dit({
    dephasage: { issue: "ouvrir", distributionRefusee: refusee({ code: "AUTRE" }) },
  });
  assert.match(texte, /pas signée par l'éditeur/);
  assert.doesNotMatch(texte, /AUTRE/);
});

test("la ligne de réussite ne dit jamais « à jour » quand la version servie est refusée", () => {
  const miseAJour = { geste: true, versionDuCoffre: "1.0.0", versionServie: "1.1.0" };
  const application = { demarree: true, miseAJour };
  assert.equal(texteDeDemarrage({ application }), MESSAGES.miseAJourFaite("1.1.0"));
  assert.equal(
    texteDeDemarrage({ application: { ...application, distributionRefusee: refusee() } }),
    MESSAGES.applicationDemarree,
  );
});

test("les conduites et les messages d'un refus ne promettent pas que l'application fonctionne", () => {
  for (const code of [C.distributionNonSignee, C.editeurInattendu, C.racineDeConfianceDepassee]) {
    const conduite = JSON.stringify(conduiteHumaine(code));
    assert.match(conduite, /ne peut pas démarrer pour l'instant/);
    for (const texte of [conduite, messageDeRefus(code)]) {
      assert.doesNotMatch(texte, /continue de fonctionner/);
    }
  }
});
