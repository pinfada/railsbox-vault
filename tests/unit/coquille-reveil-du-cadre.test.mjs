/**
 * Le RÉVEIL du cadre (#603). Le refus de la première page et l'annonce du démarrage passent par deux canaux :
 * ils arrivent dans un ordre ou dans l'autre, et l'annonce n'est poussée qu'une fois.
 *
 * Sous Chromium, une navigation demandée pendant une autre vers la même adresse peut ne pas avoir lieu. Le
 * double de cadre la PERD toujours. Les mêmes ordres sont forcés sur de vrais moteurs par
 * `tests/browser/coquille-service-applicatif.spec.mjs`.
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
  /** Ce que la dernière NAVIGATION a reçu : c'est le document que la fin du chargement affichera. */
  let rendue = null;
  const parDessus = [];
  let enVol = true;
  const replace = (chemin) => {
    if (enVol) return void parDessus.push(chemin);
    enVol = true;
    navigations.push(chemin);
  };
  const cadre = Object.assign(new EventTarget(), {
    contentWindow: { location: { pathname: "/", search: "", replace } },
    contentDocument: { readyState: "complete", documentElement: { dataset: {} } },
    setAttribute() {},
  });
  monterLaCoquilleDeCadre({
    port,
    document: { createElement: () => cadre },
    emplacement: { append() {} },
    publier() {},
  });
  await tour();
  const m = {
    navigations,
    parDessus,
    relayees: () => postes.length,
    demander(methode = "GET") {
      return m.emettre(methode, "/", (reponse) => (rendue = reponse));
    },
    /** Une SOUS-RESSOURCE : sa réponse ne change pas le document affiché. */
    charge: (chemin) => m.emettre("GET", chemin, () => {}),
    emettre(methode, chemin, postMessage) {
      const data = { ...enveloppe(TYPES_DU_CADRE.demande), methode, chemin };
      serviceWorker.dispatchEvent(evenement("message", { data, ports: [{ postMessage }] }));
      return postes.at(-1).correlation;
    },
    dire: (type, champs) =>
      port.dispatchEvent(evenement("message", { data: enveloppeDeMessage(type, champs) })),
    /** La personne recharge elle-même la page : une navigation est en vol. */
    recharger() {
      enVol = true;
      cadre.contentDocument = { ...cadre.contentDocument, readyState: "loading" };
    },
    charger() {
      enVol = false;
      const attente = { cadre: "attente", cadreCode: "CADRE_APPLICATION_EN_ATTENTE" };
      const dataset = rendue?.type === TYPES_DU_CADRE.attente ? attente : {};
      cadre.contentDocument = { readyState: "complete", documentElement: { dataset } };
      cadre.dispatchEvent(new Event("load"));
    },
  };
  return m;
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

test("refus, PUIS annonce pendant le chargement : la page est redemandée à la fin du chargement", async () => {
  const m = await monde();
  refuser(m, m.demander());
  annoncer(m);
  assert.deepEqual(m.parDessus, [], "aucune navigation par-dessus celle en cours");
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
  servir(m, m.demander());
  m.charger();
  assert.deepEqual(m.navigations, ["/"], "une page servie n'est jamais redemandée");
});

test("annonce, PUIS refus : la page refusée est redemandée, et sa redemande est relayée", async () => {
  const m = await monde();
  const correlation = m.demander();
  annoncer(m);
  assert.deepEqual(m.parDessus, [], "la page en vol n'est pas coupée");
  refuser(m, correlation);
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
  m.demander();
  assert.equal(m.relayees(), 2, "la redemande atteint la coquille au lieu d'être mise en attente");
});

test("refus, page d'attente affichée, PUIS annonce : la page est redemandée aussitôt", async () => {
  const m = await monde();
  refuser(m, m.demander());
  m.charger();
  assert.deepEqual(m.navigations, [], "rien n'est redemandé sans annonce");
  annoncer(m);
  assert.deepEqual(m.navigations, ["/"]);
});

test("« Réessayer » pendant l'attente, puis annonce : la fin de ce chargement-là réveille", async () => {
  const m = await monde();
  refuser(m, m.demander());
  m.charger();
  m.recharger();
  m.demander();
  assert.equal(m.relayees(), 1, "rien n'est relayé pendant l'attente");
  annoncer(m);
  assert.deepEqual(m.parDessus, []);
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
});

test("annonce, puis la page en vol est SERVIE : rien n'est redemandé", async () => {
  const m = await monde();
  const correlation = m.demander();
  annoncer(m);
  servir(m, correlation);
  m.charger();
  assert.deepEqual(m.navigations, []);
  assert.deepEqual(m.parDessus, [], "la page qui arrive n'est pas coupée par une navigation");
});

test("PAS DE BOUCLE : une annonce qui n'est pas le démarrage donne une redemande, pas deux", async () => {
  const m = await monde();
  const correlation = m.demander();
  annoncer(m);
  refuser(m, correlation);
  m.charger();
  refuser(m, m.demander());
  m.charger();
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
  annoncer(m);
  assert.deepEqual(m.navigations, ["/", "/"], "l'annonce suivante réveille encore");
});

test("un formulaire refusé n'est pas REJOUÉ : seule la page est redemandée", async () => {
  const m = await monde();
  const correlation = m.demander("POST");
  annoncer(m);
  refuser(m, correlation);
  assert.equal(m.relayees(), 1, "la demande refusée ne repart pas sur le port");
  m.charger();
  assert.deepEqual(m.navigations, ["/"]);
  assert.equal(m.relayees(), 1);
});

test("une réponse d'ARRIÈRE-PLAN n'efface pas l'attente de la page affichée", async () => {
  const m = await monde();
  const fond = m.charge("/arriere-plan");
  refuser(m, m.demander());
  m.charger();
  servir(m, fond);
  annoncer(m);
  assert.deepEqual(m.navigations, ["/"]);
});

test("le refus d'une IMAGE ne remplace jamais une page de l'application", async () => {
  const m = await monde();
  servir(m, m.demander());
  const image = m.charge("/image.png");
  annoncer(m);
  refuser(m, image);
  m.charger();
  annoncer(m);
  assert.deepEqual(m.navigations, []);
  assert.deepEqual(m.parDessus, []);
});

test("deux annonces coup sur coup : la même page d'attente n'est redemandée qu'une fois", async () => {
  const m = await monde();
  refuser(m, m.demander());
  m.charger();
  annoncer(m);
  annoncer(m);
  assert.deepEqual(m.navigations, ["/"]);
  assert.deepEqual(m.parDessus, []);
});

test("la page d'attente de CE dépôt porte les marques que le courtier lit", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(join(RACINE, "public/service-worker-du-cadre.mjs"), "utf8");
  assert.match(sw, /data-cadre="\$\{etat\}" data-cadre-code="\$\{echapper\(code\)\}"/u);
  assert.match(sw, /etat: "attente",[\s\S]*?code: "CADRE_APPLICATION_EN_ATTENTE"/u);
});
