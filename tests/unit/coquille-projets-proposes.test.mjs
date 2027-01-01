/**
 * Les PROJETS PROPOSÉS par le coffre (#621 ; ADR 0067, décisions 1 et 4).
 *
 * Les listes sont injectées : celle que la coquille publie est vide. La distribution lue ici est
 * RÉELLEMENT signée (`tests/fixtures/sigstore/essai-distribution-0.1.1.md`), et rien n'est simulé
 * dans sa vérification.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { verifierDistributionPourCreation } from "../../src/coquille/creation-epinglage.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";

const DEPOT = "pinfada/railsbox-vault-essai-distribution";
const ID_DEPOT = "1495612764";
const PREFIXE = `/distributions/github.com/${DEPOT}/`;
const lire = (chemin) => readFile(new URL(`../../${chemin}`, import.meta.url));
const SERVIS = new Map([
  [`${PREFIXE}latest.json`, '{"tag":"v0.1.1"}'],
  [
    `${PREFIXE}application.json`,
    await lire("tests/fixtures/sigstore/essai-distribution-0.1.1.application.json"),
  ],
  [
    `${PREFIXE}application.json.sigstore.json`,
    await lire("tests/fixtures/sigstore/essai-distribution-0.1.1.sigstore.json"),
  ],
]);
const RACINE = JSON.parse(await lire("vendor/sigstore/trusted_root.json"));

/** Le relais du dépôt d'essai, et le journal des adresses demandées. */
function relais() {
  const demandees = [];
  const recuperer = async (adresse) => {
    demandees.push(adresse);
    const corps = SERVIS.get(adresse);
    return corps === undefined
      ? new Response("", { status: 404 })
      : new Response(corps, { headers: { "Content-Type": "application/json" } });
  };
  return { demandees, recuperer };
}

const creer = (projets, { fragment = `#ouvrir=github.com/${DEPOT}`, recuperer } = {}) =>
  verifierDistributionPourCreation({
    fragment,
    recuperer: recuperer ?? relais().recuperer,
    racine: RACINE,
    origine: null,
    projets,
  });

test("un bon nom avec un mauvais numéro de dépôt est refusé avant toute création", async () => {
  const creation = await creer([{ depot: DEPOT, idDepot: "1" }]);
  assert.equal(creation.ok, false);
  assert.equal(creation.code, C.editeurInattendu);
  assert.equal(creation.raison, "idDepot");
});

test("le même projet, sous son vrai numéro, est accepté", async () => {
  const creation = await creer([{ depot: DEPOT, idDepot: ID_DEPOT }]);
  assert.equal(creation.ok, true);
  assert.equal(creation.epinglage.idDepot, ID_DEPOT);
});
