import assert from "node:assert/strict";
import test from "node:test";
import { creerCourtierDeParametres } from "../../src/coquille/courtier-de-parametres.mjs";

const declarations = [{ nom: "JETON", mode: "fourni", libelle: "Jeton du service" }];

test("une réponse périmée n'aboutit pas et une saisie vide reste facultative", async () => {
  const notifications = [];
  let compteur = 0;
  const courtier = creerCourtierDeParametres({
    notifier: (message) => notifications.push(message),
    identifiant: () => `id-${++compteur}`,
  });
  const premiere = courtier.demander(declarations);
  assert.equal(courtier.recevoir("id-0", { JETON: "etranger" }), false);
  assert.equal(courtier.recevoir("id-1", {}), true);
  assert.deepEqual(await premiere, {});
  const suivante = courtier.demander(declarations);
  assert.equal(courtier.recevoir("id-1", { JETON: "perime" }), false);
  assert.equal(courtier.recevoir("id-2", { JETON: "" }), true);
  assert.deepEqual(await suivante, {});
  assert.deepEqual(
    notifications.map(({ id }) => id),
    ["id-1", "id-2"],
  );
});

test("une réponse inconnue interrompt la demande sans divulguer sa valeur", async () => {
  const courtier = creerCourtierDeParametres({ notifier() {}, identifiant: () => "id" });
  const attente = courtier.demander(declarations);
  assert.equal(courtier.recevoir("id", { INCONNU: "secret" }), false);
  await assert.rejects(attente, (erreur) => !erreur.message.includes("secret"));
  assert.throws(() => courtier.demander(declarations), /Identifiant invalide/);
});

test("la demande refuse les secrets générables et ne peut être doublée", async () => {
  const courtier = creerCourtierDeParametres({ notifier() {}, identifiant: () => "id" });
  assert.throws(() => courtier.demander([{ nom: "CLE", mode: "genere" }]));
  const attente = courtier.demander(declarations);
  assert.throws(() => courtier.demander(declarations), /déjà en cours/);
  courtier.annuler("autre");
  assert.equal(courtier.recevoir("id", { JETON: "valeur" }), true);
  assert.deepEqual(await attente, { JETON: "valeur" });
});
