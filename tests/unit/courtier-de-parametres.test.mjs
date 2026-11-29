import assert from "node:assert/strict";
import test from "node:test";
import { creerCourtierDeParametres } from "../../src/coquille/courtier-de-parametres.mjs";

test("la demande ne publie que les noms et accepte une seule réponse correspondante", async () => {
  const notifications = [];
  const courtier = creerCourtierDeParametres({
    identifiant: () => "demande_1",
    notifier: (message) => notifications.push(message),
  });
  const attente = courtier.demander(["APP_PASSWORD"]);
  assert.deepEqual(notifications, [{ id: "demande_1", noms: ["APP_PASSWORD"] }]);
  courtier.annuler("ancien");
  assert.equal(courtier.recevoir("ancien", { APP_PASSWORD: "secret" }), false);
  assert.equal(courtier.recevoir("demande_1", { APP_PASSWORD: "secret" }), true);
  assert.deepEqual(await attente, { APP_PASSWORD: "secret" });
  assert.equal(courtier.recevoir("demande_1", { APP_PASSWORD: "secret" }), false);
});

test("une réponse invalide et l'annulation interrompent la demande sans publier de valeur", async () => {
  const courtier = creerCourtierDeParametres({ identifiant: () => "id", notifier: () => {} });
  const attente = courtier.demander(["APP_PASSWORD"]);
  assert.equal(courtier.recevoir("id", { RUBYOPT: "secret" }), false);
  await assert.rejects(attente, /interrompue/);
  const autre = courtier.demander(["APP_PASSWORD"]);
  courtier.annuler();
  await assert.rejects(autre, /interrompue/);
});

test("refuse les noms réservés et les demandes simultanées", async () => {
  const courtier = creerCourtierDeParametres({ identifiant: () => "id", notifier: () => {} });
  assert.throws(() => courtier.demander(["RUBYOPT"]), TypeError);
  const attente = courtier.demander(["APP_PASSWORD"]);
  assert.throws(() => courtier.demander(["AUTRE"]), /déjà en cours/);
  courtier.annuler();
  await assert.rejects(attente, /interrompue/);
});

test("un délai ou une notification impossible libère la demande", async () => {
  const courtier = creerCourtierDeParametres({
    identifiant: () => "id",
    notifier: () => {},
    delaiMs: 5,
  });
  await assert.rejects(courtier.demander(["APP_PASSWORD"]), /interrompue/);
  const indisponible = creerCourtierDeParametres({
    identifiant: () => "id",
    notifier: () => {
      throw new Error("interne");
    },
  });
  await assert.rejects(indisponible.demander(["APP_PASSWORD"]), /interrompue/);
});
