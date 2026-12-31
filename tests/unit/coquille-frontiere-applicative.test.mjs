import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { TYPES_APPLICATIFS, enveloppeDeMessage } from "../../src/coquille/contrat-de-messages.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { DELAI_RELAIS_COQUILLE_MS } from "../../src/coquille/relais-http.mjs";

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

const { RELAIS_EN_VOL_MAXIMUM } = await import("../../public/relais-du-worker.mjs");

const ORIGINE = "https://application.example";
const REPONSE = { statut: 200, entetes: {}, corps: "" };

function emettre(cible, type, champs = {}) {
  cible.dispatchEvent(Object.assign(new Event(type), champs));
}

function monterLaFrontiere(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let maintenant = 0;
  t.mock.method(performance, "now", () => maintenant);
  const cadre = Object.assign(new EventTarget(), {
    contentWindow: { postMessage() {} },
    setAttribute() {},
    remove() {},
  });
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
  };
  Object.assign(globalThis, {
    window,
    document,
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
  const frontiere = creerFrontiereApplicative({
    rapport,
    publier() {},
    mesurer() {},
    emplacementDuCadre: { append() {} },
    pont: {
      canal: {
        demanderLEtat: async () => ({ etat: "ouvert" }),
        relayerRequete: ({ chemin }) =>
          new Promise((repondre) => transmissions.push({ chemin, repondre })),
      },
      cycle: { estMort: () => workerMort },
      verrouillage: { signalerActivite() {} },
    },
  });
  frontiere.creerLeCadre(`${ORIGINE}/`);
  const annoncer = (origine = ORIGINE) =>
    emettre(window, "message", {
      data: enveloppeDeMessage(TYPES_APPLICATIFS.annonce),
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
    frontiere,
    cadre,
    port,
    rapport,
    transmissions,
    postes,
    annoncer,
    demander,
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

test("les 64 places d'attente sont servies dans l'ordre et la 65e est refusée", async (t) => {
  const banc = monterLaFrontiere(t);
  banc.occuperLes32Places();
  assert.equal(banc.transmissions.length, RELAIS_EN_VOL_MAXIMUM);
  const attentes = Array.from({ length: 64 }, (_, rang) => `attente-${rang}`);
  for (const nom of attentes) banc.demander(nom);
  banc.demander("en-trop");
  assert.deepEqual(
    banc.postes.map(({ correlation, code }) => [correlation, code]),
    [["en-trop", C.tropDeRequetes]],
  );
  assert.equal(banc.transmissions.length, 32);

  for (let rang = 0; rang < 96; rang += 1) {
    banc.transmissions[rang].repondre(REPONSE);
    await laisserRepondre();
  }
  assert.deepEqual(
    banc.transmissions.slice(32).map(({ chemin }) => chemin),
    attentes.map((nom) => `/${nom}`),
  );
  assert.equal(banc.rapport.relais.servies, 96);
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
  for (let rang = 1; rang < 64; rang += 1) banc.demander(`valide-${rang}`);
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
  ["à la fermeture du port par le cadre", ({ port }) => emettre(port, "close")],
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
