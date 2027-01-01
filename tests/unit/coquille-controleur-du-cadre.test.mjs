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

const { prendreLeControle } = await import("../../public/cadre/courtier-du-cadre.mjs");
const { ADRESSE_DU_SERVICE_WORKER } = await import("../../public/cadre/contrat-du-cadre.mjs");

/** Un Service Worker double : son adresse, son état, et ce qu'on lui a dit. */
function script(adresse, state = "activated") {
  const messages = [];
  return Object.assign(new EventTarget(), {
    scriptURL: new URL(adresse, "https://app.exemple").href,
    state,
    messages,
    postMessage: (message, ports = []) => messages.push({ type: message.type, port: ports[0] }),
  });
}
const ancien = () => script("/service-worker-du-cadre.mjs");
const neuf = (state) => script(ADRESSE_DU_SERVICE_WORKER, state);

function conteneur(controller, register) {
  const sw = Object.assign(new EventTarget(), { controller, register });
  sw.prendre = (suivant) => {
    sw.controller = suivant;
    sw.dispatchEvent(new Event("controllerchange"));
  };
  return sw;
}

/** L'attente, et si elle est déjà tenue. */
function attendre(controller, inscription, delaiMs = 2000) {
  const sw = conteneur(controller, async () => inscription);
  const suivi = { tenue: false, sw };
  suivi.promesse = prendreLeControle({ serviceWorker: sw, delaiMs }).then(() => {
    suivi.tenue = true;
  });
  return suivi;
}
const unTour = () => new Promise((suite) => setImmediate(suite));

test("sous l'ANCIEN contrôleur, l'application attend ; elle s'ouvre sous le neuf", async () => {
  const suivi = attendre(ancien(), {});
  await unTour();
  assert.equal(suivi.tenue, false, "l'ancien ne porte pas le refus");
  suivi.sw.prendre(ancien());
  await unTour();
  assert.equal(suivi.tenue, false, "un changement ne suffit pas : il faut le bon");
  suivi.sw.prendre(neuf());
  await suivi.promesse;
});

test("déjà sous le neuf : rien n'est attendu, même sans changement de contrôleur", async () => {
  await attendre(neuf(), { active: neuf() }).promesse;
});

test("le neuf ne vient jamais : refus dit, jamais une ouverture sous l'ancien", async () => {
  await assert.rejects(attendre(ancien(), {}, 20).promesse, { name: "TimeoutError" });
});

test("l'INSCRIPTION qui n'aboutit jamais est bornée aussi", async () => {
  const serviceWorker = conteneur(null, () => new Promise(() => {}));
  await assert.rejects(prendreLeControle({ serviceWorker, delaiMs: 20 }), { name: "TimeoutError" });
});

test("une inscription REFUSÉE rend son erreur, sans attendre la borne", async () => {
  const serviceWorker = conteneur(null, async () => {
    throw new TypeError("script injoignable");
  });
  await assert.rejects(prendreLeControle({ serviceWorker }), { name: "TypeError" });
});

test("le neuf DÉJÀ actif est prié de prendre ce document ; un ancien actif ne l'est pas", async () => {
  const actif = neuf();
  const suivi = attendre(null, { active: actif });
  await unTour();
  assert.deepEqual(
    actif.messages.map(({ type }) => type),
    ["cadre.reclamer"],
  );
  suivi.sw.prendre(actif);
  await suivi.promesse;
  const vieux = ancien();
  await assert.rejects(attendre(vieux, { active: vieux }, 20).promesse);
  assert.deepEqual(vieux.messages, []);
});

test("derrière un ancien, la RELÈVE est demandée une fois le neuf installé, pas avant", async () => {
  const suivant = neuf("installing");
  const suivi = attendre(ancien(), { active: ancien(), installing: suivant });
  await unTour();
  assert.deepEqual(suivant.messages, []);
  suivant.state = "installed";
  suivant.dispatchEvent(new Event("statechange"));
  assert.deepEqual(
    suivant.messages.map(({ type }) => type),
    ["cadre.releve"],
  );
  suivant.messages[0].port.close();
  suivi.sw.prendre(suivant);
  await suivi.promesse;
});

test("relève REFUSÉE : l'autre onglet est nommé aussitôt, sans attendre la borne", async () => {
  const suivant = neuf("installed");
  const suivi = attendre(ancien(), { active: ancien(), waiting: suivant });
  await unTour();
  suivant.messages[0].port.postMessage({ type: "cadre.releve-refusee" });
  await assert.rejects(suivi.promesse, { name: "AutreOngletError" });
});
