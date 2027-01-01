/**
 * Le courtier n'ouvre l'application que sous un Service Worker qui PORTE le refus des Workers partagés
 * (#616, ADR 0068). Un profil d'avant ce changement est encore contrôlé par l'ancien au premier chargement.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const RACINE = new URL("../../", import.meta.url);
registerHooks({
  resolve: (cible, contexte, suite) =>
    suite(cible.startsWith("/src/") ? new URL(cible.slice(1), RACINE).href : cible, contexte),
});

const { attendreLeControle } = await import("../../public/cadre/courtier-du-cadre.mjs");
const { ADRESSE_DU_SERVICE_WORKER } = await import("../../public/cadre/contrat-du-cadre.mjs");

const script = (adresse) => ({ scriptURL: new URL(adresse, "https://app.exemple").href });
const ANCIEN = script("/service-worker-du-cadre.mjs");
const NEUF = script(ADRESSE_DU_SERVICE_WORKER);

function conteneur(controller) {
  const sw = Object.assign(new EventTarget(), { controller });
  sw.prendre = (suivant) => {
    sw.controller = suivant;
    sw.dispatchEvent(new Event("controllerchange"));
  };
  return sw;
}

/** L'attente, et si elle est déjà tenue. */
function attendre(serviceWorker, { active = null, delaiMs = 200 } = {}) {
  const suivi = { tenue: false };
  suivi.promesse = attendreLeControle({ active }, { serviceWorker, delaiMs }).then(() => {
    suivi.tenue = true;
  });
  return suivi;
}
const unTour = () => new Promise((suite) => setImmediate(suite));

test("sous l'ANCIEN contrôleur, l'application attend ; elle s'ouvre sous le neuf", async () => {
  const sw = conteneur(ANCIEN);
  const suivi = attendre(sw);
  await unTour();
  assert.equal(suivi.tenue, false, "l'ancien ne porte pas le refus");
  sw.prendre(ANCIEN);
  await unTour();
  assert.equal(suivi.tenue, false, "un changement ne suffit pas : il faut le bon");
  sw.prendre(NEUF);
  await suivi.promesse;
});

test("déjà sous le neuf : rien n'est attendu, même sans changement de contrôleur", async () => {
  await attendre(conteneur(NEUF)).promesse;
});

test("le neuf ne vient jamais : refus dit, jamais une ouverture sous l'ancien", async () => {
  await assert.rejects(attendre(conteneur(ANCIEN), { delaiMs: 20 }).promesse);
});

test("seul le neuf DÉJÀ actif est prié de prendre la main", async () => {
  const messages = [];
  const actif = (base) => ({ ...base, postMessage: (m) => messages.push(m.type) });
  await assert.rejects(
    attendre(conteneur(ANCIEN), { active: actif(ANCIEN), delaiMs: 20 }).promesse,
  );
  assert.deepEqual(messages, []);
  await assert.rejects(attendre(conteneur(null), { active: actif(NEUF), delaiMs: 20 }).promesse);
  assert.deepEqual(messages, ["cadre.reclamer"]);
});
