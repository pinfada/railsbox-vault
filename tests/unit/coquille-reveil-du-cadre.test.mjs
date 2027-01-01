/**
 * Le RÉVEIL du cadre (#603) : l'annonce du démarrage arrive pendant que le cadre charge encore sa première page.
 *
 * Sous Chromium, une navigation demandée pendant une autre vers la même adresse n'a pas lieu : la page d'attente
 * restait alors pour toujours. Le double de cadre reproduit ce comportement ; l'épreuve de navigateur
 * « demandée juste AVANT la mise en service » le constate sur un vrai moteur.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { TYPES_APPLICATIFS, enveloppeDeMessage } from "../../src/coquille/contrat-de-messages.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { CONTRAT_DU_CADRE, TYPES_DU_CADRE } from "../../public/cadre/contrat-du-cadre.mjs";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
registerHooks({
  resolve: (specifier, context, suivant) =>
    suivant(
      specifier.startsWith("/src/") ? pathToFileURL(join(RACINE, specifier)).href : specifier,
      context,
    ),
});

globalThis.parent = {
  get location() {
    throw new Error("origine distincte");
  },
};
globalThis.location = { href: "http://localhost:4180/document-applicatif.html", origin: "x" };

const evenement = (type, champs) => Object.assign(new Event(type), champs);
const tour = () => new Promise((rendre) => setImmediate(rendre));
let rang = 0;

/** Un courtier NEUF, son port, et un cadre dont la première page est encore en vol. */
async function monde() {
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: { scriptURL: "https://app.exemple/service-worker-du-cadre.mjs?gardes=2" },
    register: async () => ({}),
  });
  Object.defineProperty(globalThis, "navigator", { value: { serviceWorker }, configurable: true });
  rang += 1;
  const { monterLaCoquilleDeCadre } = await import(
    `../../public/cadre/courtier-du-cadre.mjs?monde=${rang}`
  );
  const postes = [];
  const port = Object.assign(new EventTarget(), { postMessage: (message) => postes.push(message) });
  const navigations = [];
  const parDessus = [];
  let enVol = true;
  const replace = (chemin) => {
    if (enVol) return void parDessus.push(chemin);
    enVol = true;
    navigations.push(chemin);
  };
  const cadre = Object.assign(new EventTarget(), {
    contentWindow: { location: { pathname: "/", search: "", replace } },
    setAttribute() {},
  });
  monterLaCoquilleDeCadre({
    port,
    document: { createElement: () => cadre },
    emplacement: { append() {} },
    publier() {},
  });
  await tour();
  return {
    navigations,
    parDessus,
    demander() {
      const data = { ...enveloppe(TYPES_DU_CADRE.demande), methode: "GET", chemin: "/" };
      serviceWorker.dispatchEvent(evenement("message", { data, ports: [{ postMessage() {} }] }));
      return postes.at(-1).correlation;
    },
    dire: (type, champs) =>
      port.dispatchEvent(evenement("message", { data: enveloppeDeMessage(type, champs) })),
    charger() {
      enVol = false;
      cadre.dispatchEvent(new Event("load"));
    },
  };
}

const enveloppe = (type) => ({
  contrat: CONTRAT_DU_CADRE.id,
  version: CONTRAT_DU_CADRE.version,
  type,
});
const refuser = (m, correlation) =>
  m.dire(TYPES_APPLICATIFS.refus, {
    code: CODES_REFUS_COQUILLE.applicationNonDemarree,
    message: "…",
    correlation,
  });
const servir = (m, correlation) =>
  m.dire(TYPES_APPLICATIFS.requeteHttpReponse, {
    correlation,
    statut: 200,
    entetes: {},
    corps: "",
  });
const annoncer = (m) => m.dire(TYPES_APPLICATIFS.barriere, { barrieres: 2 });

test("refusée, puis annonce AVANT la fin du chargement : la page est redemandée, une fois", async () => {
  const m = await monde();
  refuser(m, m.demander());
  annoncer(m);
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
  servir(m, m.demander());
  m.charger();
  assert.deepEqual(m.navigations, ["/"], "une page servie n'est jamais redemandée");
});

test("annonce en vol, mais la page en vol est SERVIE : rien n'est redemandé", async () => {
  const m = await monde();
  const correlation = m.demander();
  annoncer(m);
  servir(m, correlation);
  m.charger();
  assert.deepEqual(m.navigations, []);
  assert.deepEqual(m.parDessus, [], "la page qui arrive n'est pas coupée par une navigation");
});

test("une annonce d'AVANT le refus ne réveille rien ; la suivante, page chargée, réveille", async () => {
  const m = await monde();
  const correlation = m.demander();
  annoncer(m);
  refuser(m, correlation);
  m.charger();
  assert.deepEqual(m.navigations, []);
  annoncer(m);
  assert.deepEqual(m.navigations, ["/"]);
});

test("deux annonces, la seconde pendant la redemande : la page refusée entre-temps est redemandée", async () => {
  const m = await monde();
  refuser(m, m.demander());
  m.charger();
  annoncer(m);
  refuser(m, m.demander());
  annoncer(m);
  m.charger();
  assert.deepEqual(m.navigations, ["/", "/"]);
});
