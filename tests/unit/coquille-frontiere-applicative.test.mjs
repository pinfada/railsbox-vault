import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import {
  TYPES_APPLICATIFS,
  TYPES_RELAIS,
  enveloppeDeMessage,
} from "../../src/coquille/contrat-de-messages.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { DELAI_RELAIS_COQUILLE_MS } from "../../src/coquille/relais-http.mjs";
import { createSerialHttpClient } from "../../src/vm/serial-http-client.mjs";

registerHooks({
  resolve(specifier, contexte, suivant) {
    if (specifier.startsWith("/src/")) {
      return suivant(new URL(`../..${specifier}`, import.meta.url).href, contexte);
    }
    return suivant(specifier, contexte);
  },
});

const { creerFrontiereApplicative } =
  await import("../../public/coquille/frontiere-applicative.mjs");

const { blocsDeLEcran } = await import("../../public/coquille/blocs-de-l-ecran.mjs");

const { RELAIS_EN_VOL_MAXIMUM, brancherLeRelaisDuWorker } =
  await import("../../public/relais-du-worker.mjs");

const ORIGINE = "https://application.example";
const REPONSE = { statut: 200, entetes: {}, corps: "" };

function emettre(cible, type, champs = {}) {
  cible.dispatchEvent(Object.assign(new Event(type), champs));
}

function monterLaFrontiere(t, { relayerRequete, onglet = { sessionAVider: false } } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let maintenant = 0;
  t.mock.method(performance, "now", () => maintenant);
  let observer = null;
  const adresses = [];
  let retenues = 0;
  const cadre = Object.assign(new EventTarget(), {
    contentWindow: { postMessage: (message) => adresses.push(message.type) },
    setAttribute() {},
    remove() {
      cadre.parentNode = null;
      observer?.();
    },
  });
  const emplacementDuCadre = {
    append(element) {
      element.parentNode = emplacementDuCadre;
    },
  };
  const window = new EventTarget();
  const document = { createElement: () => cadre };
  const postes = [];
  let fermetures = 0;
  let workerMort = false;
  const port = Object.assign(new EventTarget(), {
    start() {},
    close() {
      fermetures += 1;
    },
    postMessage: (donnee) => postes.push(donnee),
  });
  const anciens = {
    window: globalThis.window,
    document: globalThis.document,
    MessageChannel: globalThis.MessageChannel,
    MutationObserver: globalThis.MutationObserver,
  };
  Object.assign(globalThis, {
    window,
    document,
    MutationObserver: class {
      constructor(reagir) {
        observer = reagir;
      }
      observe() {}
      disconnect() {
        observer = null;
      }
    },
    MessageChannel: class {
      port1 = port;
      port2 = new EventTarget();
    },
  });
  t.after(() => Object.assign(globalThis, anciens));
  const rapport = {
    canalPrivilegie: "etabli",
    origineApplicative: ORIGINE,
    portOctroye: false,
    journal: [],
    annoncesRefusees: 0,
    refusDAnnonce: {},
    requetesRefusees: 0,
    refusDeRequete: {},
    relais: { demandees: 0, servies: 0, octetsRendus: 0, abandonnees: 0 },
  };
  const transmissions = [];
  const demandesDEtat = [];
  const frontiere = creerFrontiereApplicative({
    rapport,
    publier() {},
    mesurer() {},
    emplacementDuCadre,
    pont: {
      canal: {
        demanderLEtat: () => new Promise((repondre) => demandesDEtat.push(repondre)),
        relayerRequete:
          relayerRequete ??
          ((requete) =>
            new Promise((repondre, echouer) =>
              transmissions.push({ ...requete, repondre, echouer }),
            )),
      },
      cycle: { estMort: () => workerMort },
      verrouillage: { signalerActivite() {} },
      repere: { retenir: () => (retenues += 1) },
    },
  });
  frontiere.creerLeCadre(`${ORIGINE}/`, onglet);
  const annoncer = (origine = ORIGINE, constat = {}) =>
    emettre(window, "message", {
      data: enveloppeDeMessage(TYPES_APPLICATIFS.annonce, constat),
      ports: [],
      origin: origine,
      source: cadre.contentWindow,
    });
  const demander = (correlation, champs = {}) =>
    emettre(port, "message", {
      data: enveloppeDeMessage(TYPES_APPLICATIFS.requeteHttp, {
        correlation,
        methode: "GET",
        chemin: `/${correlation}`,
        entetes: {},
        corps: null,
        ...champs,
      }),
      ports: [],
    });
  return {
    adresses,
    retenues: () => retenues,
    frontiere,
    cadre,
    port,
    rapport,
    transmissions,
    demandesDEtat,
    postes,
    annoncer,
    demander,
    demanderLEtat(correlation) {
      emettre(port, "message", {
        data: enveloppeDeMessage(TYPES_APPLICATIFS.etat, { correlation }),
        ports: [],
      });
    },
    fermetures: () => fermetures,
    charger: () => emettre(cadre, "load"),
    constaterLaMort() {
      workerMort = true;
    },
    avancer(temps) {
      maintenant += temps;
      t.mock.timers.tick(temps);
    },
    mettreLHorloge(temps) {
      maintenant = temps;
    },
    occuperLes32Places() {
      annoncer();
      for (let rang = 0; rang < 32; rang += 1) demander(`active-${rang}`);
      assert.equal(transmissions.length, 32);
    },
  };
}

const laisserRepondre = () => new Promise((rendre) => setImmediate(rendre));

test("les 160 places d'attente sont servies dans l'ordre et la 161e est refusée", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  assert.equal(banc.transmissions.length, RELAIS_EN_VOL_MAXIMUM);
  const attentes = Array.from({ length: 160 }, (_, rang) => `attente-${rang}`);
  for (const nom of attentes) banc.demander(nom);
  banc.demander("en-trop");
  assert.deepEqual(
    banc.postes.map(({ correlation, code }) => [correlation, code]),
    [["en-trop", C.tropDeRequetes]],
  );
  assert.equal(banc.transmissions.length, 32);

  for (let rang = 0; rang < 192; rang += 1) {
    banc.transmissions[rang].repondre(REPONSE);
    await laisserRepondre();
  }
  assert.deepEqual(
    banc.transmissions.slice(32).map(({ chemin }) => chemin),
    attentes.map((nom) => `/${nom}`),
  );
  assert.equal(banc.rapport.relais.servies, 192);
  assert.equal(banc.rapport.requetesRefusees, 1);
});

test("l'origine, la forme, la méthode et les doublons sont jugés sans prendre une place", (t) => {
  const banc = monterLaFrontiere(t);
  banc.annoncer("https://autre.example");
  assert.equal(banc.rapport.portOctroye, false);
  assert.equal(banc.rapport.refusDAnnonce[C.annonceOrigine], 1);

  banc.occuperLes32Places();
  banc.demander("attente");
  banc.demander("attente");
  for (let rang = 1; rang < 160; rang += 1) banc.demander(`valide-${rang}`);
  banc.demander("forme", { champ: "en trop" });
  banc.demander("methode", { methode: "DELETE" });
  banc.demander("excedent");
  assert.deepEqual(
    banc.postes.map(({ code }) => code),
    [C.correlationDupliquee, C.messageMalforme, C.requeteHttpRefusee, C.tropDeRequetes],
  );
});

test("les corps atteignent exactement 4 Mio en attente et libèrent leur place au départ", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  const corps = "A".repeat(1024 * 1024);
  banc.demander("corps-1", { methode: "POST", corps });
  banc.demander("corps-2", { methode: "POST", corps });
  banc.demander("corps-en-trop", { methode: "POST", corps: "AAAA" });
  banc.demander("sans-corps");
  assert.deepEqual(
    banc.postes.map(({ correlation, code }) => [correlation, code]),
    [["corps-en-trop", C.tropDeRequetes]],
  );

  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  assert.equal(banc.transmissions[32].chemin, "/corps-1");
  banc.demander("corps-3", { methode: "POST", corps });
  assert.equal(banc.postes.filter(({ code }) => code).length, 1);
});

test("une attente expirée rend sa corrélation et son budget de corps", (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  const corps = "A".repeat(1024 * 1024);
  banc.demander("attente-1", { methode: "POST", corps });
  banc.avancer(1);
  banc.demander("attente-2", { methode: "POST", corps });
  banc.avancer(DELAI_RELAIS_COQUILLE_MS - 1);
  assert.deepEqual(
    banc.postes
      .filter(({ correlation }) => correlation.startsWith("attente-"))
      .map(({ correlation, code }) => [correlation, code]),
    [["attente-1", C.gesteRompu]],
  );
  banc.demander("attente-1", { methode: "POST", corps });
  assert.equal(banc.postes.filter(({ correlation }) => correlation === "attente-1").length, 1);
  assert.equal(banc.transmissions.length, 32);
});

test("au réveil de la file, une échéance déjà dépassée empêche tout départ", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  banc.demander("attente-expiree");
  // L'horloge avance avant que la boucle d'événements ne livre les minuteries.
  banc.mettreLHorloge(DELAI_RELAIS_COQUILLE_MS);
  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  assert.equal(banc.transmissions.length, 32);
  assert.equal(
    banc.postes.find(({ correlation }) => correlation === "attente-expiree")?.code,
    C.gesteRompu,
  );
});

test("le séjour dans la file compte dans le délai de réponse et un retour tardif est écarté", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  banc.demander("attente");
  banc.avancer(DELAI_RELAIS_COQUILLE_MS - 1);
  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  assert.equal(banc.transmissions[32].chemin, "/attente");
  banc.avancer(1);
  assert.equal(
    banc.postes.find(({ correlation }) => correlation === "attente")?.code,
    C.gesteRompu,
  );
  banc.transmissions[32].repondre(REPONSE);
  await laisserRepondre();
  assert.deepEqual(
    banc.postes.filter(({ correlation }) => correlation === "attente").map(({ code }) => code),
    [C.gesteRompu],
  );
});

for (const [fin, terminer] of [
  ["au verrouillage", ({ frontiere }) => frontiere.retirerLeCadre()],
  ["au rechargement du cadre", ({ charger }) => charger()],
  ["au retrait du cadre", ({ cadre }) => cadre.remove()],
]) {
  test(`la file est vidée immédiatement ${fin}`, async (t) => {
    const banc = monterLaFrontiere(t);
    banc.occuperLes32Places();
    banc.charger();
    banc.demander("attente");
    const annulerLaMinuterie = t.mock.method(globalThis, "clearTimeout");
    terminer(banc);
    assert.equal(annulerLaMinuterie.mock.callCount(), 1);
    assert.equal(banc.fermetures(), 1);
    assert.equal(banc.rapport.relais.abandonnees, 1);
    banc.transmissions[0].repondre(REPONSE);
    await laisserRepondre();
    assert.equal(banc.transmissions.length, 32);
    assert.deepEqual(banc.postes, []);
  });
}

test("la mort du Worker abandonne la file et empêche un nouveau départ", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  banc.demander("attente");
  banc.constaterLaMort();
  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  banc.demander("apres-la-mort");
  assert.equal(banc.transmissions.length, 32);
  assert.equal(banc.rapport.relais.abandonnees, 3);
  assert.deepEqual(banc.postes, []);
});

test("la question d'état reste servie après la mort du Worker, même si elle était en file", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.annoncer();
  banc.demanderLEtat("etat-en-vol");
  for (let rang = 0; rang < 31; rang += 1) banc.demander(`active-${rang}`);
  banc.demander("http-en-attente");
  banc.demanderLEtat("etat-en-attente");
  banc.constaterLaMort();
  banc.demandesDEtat[0]({ etat: "verrouille" });
  await laisserRepondre();
  assert.equal(banc.transmissions.length, 31);
  assert.equal(banc.rapport.relais.abandonnees, 1);
  banc.demandesDEtat[1]({ etat: "verrouille" });
  await laisserRepondre();
  banc.demanderLEtat("etat-suivant");
  banc.demandesDEtat[2]({ etat: "verrouille" });
  await laisserRepondre();
  assert.deepEqual(
    banc.postes.map(({ correlation, etat }) => [correlation, etat]),
    [
      ["etat-en-vol", "verrouille"],
      ["etat-en-attente", "verrouille"],
      ["etat-suivant", "verrouille"],
    ],
  );
});

test("une réponse d'état arrivée après le verrouillage est écartée", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.annoncer();
  banc.demanderLEtat("etat");
  banc.frontiere.retirerLeCadre();
  banc.demandesDEtat[0]({ etat: "ouvert" });
  await laisserRepondre();
  assert.deepEqual(banc.postes, []);
});

test("une demande HTTP expirée en file après la mort du Worker est abandonnée", (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  banc.demander("attente");
  banc.constaterLaMort();
  banc.avancer(DELAI_RELAIS_COQUILLE_MS);
  assert.equal(banc.rapport.relais.abandonnees, 1);
  assert.deepEqual(banc.postes, []);
});

test("une réponse arrivée à temps désarme sa minuterie", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.annoncer();
  banc.demander("a-temps");
  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  banc.avancer(DELAI_RELAIS_COQUILLE_MS);
  assert.deepEqual(
    banc.postes.map(({ type }) => type),
    [TYPES_APPLICATIFS.requeteHttpReponse],
  );
});

const ERREUR_HTTP = Object.assign(new Error("Le guest a refusé la demande."), {
  code: C.requeteHttpRefusee,
});

test("une erreur tardive après le signal de délai ne provoque aucun second refus", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.annoncer();
  banc.demander("tardive");
  banc.avancer(DELAI_RELAIS_COQUILLE_MS);
  banc.transmissions[0].echouer(ERREUR_HTTP);
  await laisserRepondre();
  assert.deepEqual(
    banc.postes.map(({ code }) => code),
    [C.gesteRompu],
  );
});

for (const [resultat, rendre] of [
  ["réponse", ({ repondre }) => repondre(REPONSE)],
  ["erreur", ({ echouer }) => echouer(ERREUR_HTTP)],
]) {
  test(`une ${resultat} après l'échéance est écartée même avant la livraison de la minuterie`, async (t) => {
    const banc = monterLaFrontiere(t);
    banc.annoncer();
    banc.demander("tardive");
    banc.mettreLHorloge(DELAI_RELAIS_COQUILLE_MS);
    rendre(banc.transmissions[0]);
    await laisserRepondre();
    assert.deepEqual(
      banc.postes.map(({ code }) => code),
      [C.gesteRompu],
    );
  });
}

test("les en-têtes gardés en file respectent la liste et les variantes de casse", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  banc.demander("attente", {
    entetes: { Cookie: "interdit", Accept: "text/html", accept: "text/plain" },
  });
  banc.transmissions[0].repondre(REPONSE);
  await laisserRepondre();
  assert.deepEqual(banc.transmissions[32].entetes, { accept: "text/plain" });
});

test("un onglet à EFFACER n'obtient le port qu'après l'avoir dit ; l'onglet n'est retenu qu'alors", (t) => {
  // `null` : une décision absente fait effacer.
  for (const onglet of [{ sessionAVider: true }, null, {}]) {
    const f = monterLaFrontiere(t, { onglet });
    f.annoncer();
    f.annoncer(ORIGINE, { sessionVide: "oui" });
    assert.deepEqual(f.adresses, Array(2).fill(TYPES_APPLICATIFS.sessionAVider));
    assert.equal(f.rapport.portOctroye, false);
    assert.equal(f.retenues(), 0);
    f.annoncer("https://autre.example", { sessionVide: true });
    assert.equal(f.rapport.portOctroye, false);
    f.annoncer(ORIGINE, { sessionVide: true });
    assert.equal(f.adresses.at(-1), TYPES_APPLICATIFS.octroi);
    assert.equal(f.rapport.portOctroye, true);
    assert.equal(f.retenues(), 1);
    t.mock.reset();
  }
});

test("un onglet déjà effacé pour ce coffre reçoit le port à la première annonce", (t) => {
  const f = monterLaFrontiere(t);
  f.annoncer();
  assert.deepEqual(f.adresses, [TYPES_APPLICATIFS.octroi]);
  assert.equal(f.retenues(), 0);
});

for (const [motif, trames, code] of [
  ["taille", "@VLT1 RSB r1 33554432\n", C.reponseHttpTropGrande],
  ["délai", "", C.gesteRompu],
  ["trame", "@VLT1 RSB r1 42\n@VLT1 DAT r1 $\n", C.gesteRompu],
]) {
  test(`la file libère une place après un refus du pont (${motif})`, async (t) => {
    let ecouter;
    const reglements = new Map();
    const chemins = [];
    const client = createSerialHttpClient({ send() {} });
    brancherLeRelaisDuWorker({
      port: {
        addEventListener: (_type, rappel) => {
          ecouter = rappel;
        },
        start() {},
        postMessage({ correlation, type, ...reponse }) {
          const { resolve, reject } = reglements.get(correlation);
          reglements.delete(correlation);
          if (type === TYPES_RELAIS.refus) reject(reponse);
          else resolve(reponse);
        },
      },
      sessionCourante: () => ({
        requeteHttp(methode, chemin, reglages) {
          chemins.push(chemin);
          return client.request(methode, chemin, {
            ...reglages,
            timeoutMs: chemin === "/active-0" ? 5 : 500,
          });
        },
      }),
    });
    const banc = monterLaFrontiere(t, {
      relayerRequete: (requete) =>
        new Promise((resolve, reject) => {
          const correlation = requete.chemin.slice(1);
          reglements.set(correlation, { resolve, reject });
          ecouter({ data: enveloppeDeMessage(TYPES_RELAIS.requete, { ...requete, correlation }) });
        }),
    });
    banc.annoncer();
    for (let rang = 0; rang < RELAIS_EN_VOL_MAXIMUM; rang += 1) banc.demander(`active-${rang}`);
    banc.demander("premiere-attente");
    banc.demander("seconde-attente");
    assert.equal(chemins.length, RELAIS_EN_VOL_MAXIMUM);

    if (motif === "délai") banc.avancer(5);
    else client.ingest(trames);
    await laisserRepondre();

    assert.deepEqual(
      banc.postes.map(({ correlation, code }) => [correlation, code]),
      [["active-0", code]],
    );
    assert.deepEqual(chemins.slice(RELAIS_EN_VOL_MAXIMUM), ["/premiere-attente"]);
    assert.equal(client.pendingCount(), RELAIS_EN_VOL_MAXIMUM);
  });
}

test("le courtier (#640) : présent dès l'octroi, et plus aucun délai ne le dément", (t) => {
  const banc = monterLaFrontiere(t);
  assert.equal(banc.rapport.courtier, "attendu");
  banc.charger();
  banc.annoncer();
  assert.equal(banc.rapport.courtier, "present");
  banc.avancer(60_000);
  assert.equal(banc.rapport.courtier, "present");
  banc.frontiere.retirerLeCadre();
  assert.equal(banc.rapport.courtier, null);
});

test("le courtier : chargé sans annonce, injoignable après 3 s ; une page chargée ensuite ne le rend pas", (t) => {
  const banc = monterLaFrontiere(t);
  banc.charger();
  banc.avancer(2_999);
  assert.equal(banc.rapport.courtier, "attendu");
  banc.avancer(1);
  assert.equal(banc.rapport.courtier, "injoignable");
  // Le courtier arrive à la place d'une page d'erreur : la frontière a cessé de servir, l'avis reste.
  banc.annoncer();
  banc.charger();
  assert.equal(banc.rapport.courtier, "injoignable");
});

test("le courtier : sans chargement, 30 s ; une annonce tardive rend l'application", (t) => {
  const banc = monterLaFrontiere(t);
  banc.avancer(29_999);
  assert.equal(banc.rapport.courtier, "attendu");
  banc.avancer(1);
  assert.equal(banc.rapport.courtier, "injoignable");
  banc.annoncer();
  banc.charger();
  banc.avancer(60_000);
  assert.equal(banc.rapport.courtier, "present");
});

test("le courtier : le cadre retiré avant la réponse n'est jamais dit injoignable", (t) => {
  const banc = monterLaFrontiere(t);
  banc.frontiere.retirerLeCadre();
  banc.avancer(60_000);
  assert.equal(banc.rapport.courtier, null);
});

const departOffert = (rapport) =>
  blocsDeLEcran({
    ecranId: "travailler",
    observation: { moyens: ["phrase"] },
    rapport,
    passkeyConnue: false,
    demarrageEnCours: false,
  }).includes("application");

test("le courtier : le cadre retiré par un TIERS est dit injoignable, sans démarrage offert", (t) => {
  const banc = monterLaFrontiere(t);
  banc.charger();
  banc.annoncer();
  assert.equal(departOffert(banc.rapport), true);
  banc.cadre.remove();
  assert.equal(banc.rapport.courtier, "injoignable");
  assert.equal(departOffert(banc.rapport), false);
});

test("le courtier : le retrait du VERROUILLAGE ne laisse ni avis ni alerte à venir", (t) => {
  const banc = monterLaFrontiere(t);
  banc.charger();
  banc.frontiere.retirerLeCadre();
  banc.avancer(60_000);
  assert.equal(banc.rapport.courtier, null);
});
