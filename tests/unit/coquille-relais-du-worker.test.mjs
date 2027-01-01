/**
 * Le RELAIS côté WORKER DE CONFIANCE (`public/relais-du-worker.mjs`), exécuté sans navigateur ni
 * machine virtuelle (#192 ; revues de la PR #203 : sécurité 3, intégration 7).
 *
 * Le module est chargé TEL QUEL : seuls ses spécificateurs racine (`/src/…`) sont résolus vers le
 * dépôt par un crochet de résolution, exactement ce que le serveur fait pour le navigateur. Le port
 * est un double qui retient ce que le relais poste ; la session guest, un double qui répond.
 *
 * Ce que ce fichier prouve, et qu'aucune épreuve ne produisait :
 *
 *  - un corps que la garde admettait et qu'`atob` refusait faisait JETER le Worker dans son chemin
 *    de refus : trente-deux messages forgés laissaient trente-deux corrélations sans réponse ;
 *  - `VAULT_COQUILLE_REPONSE_HTTP_TROP_GRANDE` et `VAULT_COQUILLE_TROP_DE_REQUETES` sont RENDUS,
 *    et non seulement écrits dans le modèle de menace.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

registerHooks({
  resolve(specifier, context, suivant) {
    if (
      specifier.startsWith("./src/") &&
      context.parentURL?.endsWith("/public/service-worker-du-cadre.mjs")
    ) {
      return suivant(pathToFileURL(join(RACINE, specifier)).href, context);
    }
    if (specifier.startsWith("/src/")) {
      return suivant(pathToFileURL(join(RACINE, specifier)).href, context);
    }
    return suivant(specifier, context);
  },
});

const { RELAIS_EN_VOL_MAXIMUM, brancherLeRelaisDuWorker } =
  await import("../../public/relais-du-worker.mjs");
const { TYPES_RELAIS, enveloppeDeMessage } =
  await import("../../src/coquille/contrat-de-messages.mjs");
const { CODES_REFUS_COQUILLE } = await import("../../src/coquille/refus-de-coquille.mjs");
const { CHEMIN_DU_COURTIER, PLAFOND_CORPS_DE_REPONSE_OCTETS } =
  await import("../../src/coquille/relais-http.mjs");
const { TYPES_DU_CADRE } = await import("../../public/cadre/contrat-du-cadre.mjs");
const { createSerialHttpClient } = await import("../../src/vm/serial-http-client.mjs");

/** Un PORT double : il retient ce que le relais poste, et livre ce qu'on lui envoie. */
function portDouble() {
  const ecouteurs = [];
  const postes = [];
  return {
    postes,
    addEventListener: (_type, ecouteur) => ecouteurs.push(ecouteur),
    start() {},
    postMessage: (message) => postes.push(message),
    livrer: (data) => {
      for (const ecouteur of ecouteurs) ecouteur({ data, ports: [] });
    },
  };
}

/** Une requête relayée, sous l'enveloppe du canal de relais. */
function requete(correlation, champs = {}) {
  return enveloppeDeMessage(TYPES_RELAIS.requete, {
    correlation,
    methode: "GET",
    chemin: "/",
    entetes: {},
    corps: null,
    ...champs,
  });
}

/** Une session qui répond « 200, vide » à tout, et compte ce qu'on lui a demandé. */
function sessionQuiRepond(corps = new Uint8Array(0)) {
  const session = {
    demandes: 0,
    async requeteHttp() {
      session.demandes += 1;
      return { statut: 200, entetes: {}, entetesRepetees: [], corps };
    },
  };
  return session;
}

/** Une réponse « 200, vide » du guest. */
const REPONSE_VIDE = Object.freeze({
  statut: 200,
  entetes: {},
  entetesRepetees: [],
  corps: new Uint8Array(0),
});

/** Laisse le relais finir ce qui est en vol. */
const apresLesPromesses = () => new Promise((regler) => setTimeout(regler, 20));

test("32 corps FORGÉS admis puis refusés par atob : chacun reçoit SON refus, aucun ne jette", async (t) => {
  const rejets = [];
  const surRejet = (raison) => rejets.push(raison);
  process.on("unhandledRejection", surRejet);
  t.after(() => process.off("unhandledRejection", surRejet));

  const port = portDouble();
  const session = sessionQuiRepond();
  brancherLeRelaisDuWorker({ port, sessionCourante: () => session });
  const forges = Array.from({ length: 32 }, (_, rang) => `f${rang}`);
  port.livrer(requete("bon-avant"));
  for (const [rang, correlation] of forges.entries()) {
    port.livrer(requete(correlation, { methode: "POST", corps: rang % 2 === 0 ? "A" : "AAAA=" }));
  }
  port.livrer(requete("bon-apres"));
  await apresLesPromesses();

  assert.deepEqual(rejets, []);
  const parCorrelation = new Map(port.postes.map((message) => [message.correlation, message]));
  assert.equal(port.postes.length, 34, "une réponse par corrélation, ni plus ni moins");
  for (const correlation of forges) {
    const rendu = parCorrelation.get(correlation);
    assert.equal(rendu?.type, TYPES_RELAIS.refus, correlation);
    assert.equal(rendu.code, CODES_REFUS_COQUILLE.requeteHttpRefusee, correlation);
  }
  // Les deux requêtes bien formées sont servies : le banc mesure la garde, pas une panne du montage.
  assert.equal(parCorrelation.get("bon-avant")?.type, TYPES_RELAIS.reponse);
  assert.equal(parCorrelation.get("bon-apres")?.type, TYPES_RELAIS.reponse);
  assert.equal(session.demandes, 2, "aucun corps forgé n'atteint le guest");
});

test("une erreur de la plate-forme portant un `code` étranger rend GESTE_ROMPU, jamais un jet", async () => {
  const port = portDouble();
  brancherLeRelaisDuWorker({
    port,
    sessionCourante: () => ({
      async requeteHttp() {
        throw Object.assign(new Error("panne"), { code: 5 });
      },
    }),
  });
  port.livrer(requete("r1"));
  await apresLesPromesses();
  assert.deepEqual(
    port.postes.map(({ type, code, correlation }) => ({ type, code, correlation })),
    [{ type: TYPES_RELAIS.refus, code: CODES_REFUS_COQUILLE.gesteRompu, correlation: "r1" }],
  );
});

test("une réponse au-delà du plafond est REFUSÉE entière, jamais rendue tronquée (revue #203, 7)", async () => {
  const port = portDouble();
  const trop = new Uint8Array(PLAFOND_CORPS_DE_REPONSE_OCTETS + 1);
  brancherLeRelaisDuWorker({ port, sessionCourante: () => sessionQuiRepond(trop) });
  port.livrer(requete("lourde"));
  await apresLesPromesses();
  assert.equal(port.postes.length, 1);
  assert.equal(port.postes[0].type, TYPES_RELAIS.refus);
  assert.equal(port.postes[0].code, CODES_REFUS_COQUILLE.reponseHttpTropGrande);
  assert.equal(port.postes[0].correlation, "lourde");
  // Au plafond exact, elle passe : la borne est la borne, pas une approximation.
  const juste = portDouble();
  brancherLeRelaisDuWorker({
    port: juste,
    sessionCourante: () => sessionQuiRepond(new Uint8Array(PLAFOND_CORPS_DE_REPONSE_OCTETS)),
  });
  juste.livrer(requete("au-plafond"));
  await apresLesPromesses();
  assert.equal(juste.postes[0].type, TYPES_RELAIS.reponse);
});

test("une rafale au-delà de la borne en vol reçoit TROP_DE_REQUETES, et le guest n'en voit rien", async () => {
  const port = portDouble();
  const reglements = [];
  const session = {
    demandes: 0,
    retenir: true,
    requeteHttp() {
      session.demandes += 1;
      if (!session.retenir) return Promise.resolve(REPONSE_VIDE);
      return new Promise((regler) => reglements.push(regler));
    },
  };
  brancherLeRelaisDuWorker({ port, sessionCourante: () => session });
  for (let rang = 0; rang <= RELAIS_EN_VOL_MAXIMUM; rang += 1) port.livrer(requete(`q${rang}`));
  await apresLesPromesses();

  assert.equal(session.demandes, RELAIS_EN_VOL_MAXIMUM);
  assert.deepEqual(
    port.postes.map(({ code, correlation }) => ({ code, correlation })),
    [{ code: CODES_REFUS_COQUILLE.tropDeRequetes, correlation: `q${RELAIS_EN_VOL_MAXIMUM}` }],
  );
  // Une fois le vol vidé, la requête suivante passe : la borne compte ce qui est EN VOL.
  session.retenir = false;
  for (const regler of reglements) regler(REPONSE_VIDE);
  await apresLesPromesses();
  port.livrer(requete("apres-la-rafale"));
  await apresLesPromesses();
  const apres = port.postes.find(({ correlation }) => correlation === "apres-la-rafale");
  assert.equal(apres?.type, TYPES_RELAIS.reponse);
});

function emettreReponseDuPont(client, id, tete, corps) {
  const brut = Buffer.concat([Buffer.from(tete), corps]);
  const charge = brut.toString("base64");
  client.ingest(`@VLT1 RSB ${id} ${brut.length}\n`);
  for (let debut = 0; debut < charge.length; debut += 8000) {
    client.ingest(`@VLT1 DAT ${id} ${charge.slice(debut, debut + 8000)}\n`);
  }
  client.ingest(`@VLT1 END ${id}\n`);
}

/** Exécute la lecture de la page avec le vrai Service Worker et un courtier double. */
async function monterLeCadre(t, reponses) {
  const origine = "https://application.example";
  const ecouteurs = new Map();
  const courtier = {
    id: "courtier",
    url: origine + CHEMIN_DU_COURTIER,
    postMessage(demande, [port]) {
      if (demande.type === TYPES_DU_CADRE.presence) {
        port.postMessage({ type: TYPES_DU_CADRE.presenceReponse, porte: true });
      } else {
        const rendu = reponses.get(demande.chemin.slice(1));
        const type =
          rendu?.type === TYPES_RELAIS.reponse ? TYPES_DU_CADRE.reponse : TYPES_DU_CADRE.refus;
        port.postMessage({ ...rendu, type });
      }
      port.close();
    },
  };
  const ancienSelf = globalThis.self;
  globalThis.self = {
    location: { origin: origine },
    clients: { matchAll: async () => [courtier], get: async () => courtier },
    addEventListener: (type, ecouter) => ecouteurs.set(type, ecouter),
  };
  t.after(() => {
    if (ancienSelf === undefined) delete globalThis.self;
    else globalThis.self = ancienSelf;
  });
  await import("../../public/service-worker-du-cadre.mjs");

  return (chemin) =>
    new Promise((respondWith) =>
      ecouteurs.get("fetch")({
        respondWith,
        request: {
          url: origine + chemin,
          method: "GET",
          mode: "navigate",
          destination: "iframe",
          headers: new Headers(),
        },
      }),
    );
}

test("les 8 Mio du corps passent à l'octet près avec les en-têtes du pont", async (t) => {
  const port = portDouble();
  const client = createSerialHttpClient({ send() {} });
  brancherLeRelaisDuWorker({ port, sessionCourante: () => ({ requeteHttp: client.request }) });
  const corps = Buffer.alloc(PLAFOND_CORPS_DE_REPONSE_OCTETS, 0x7a);
  corps[0] = 0;
  corps[corps.length - 1] = 255;
  // 100 lignes HTTP valides de 64 Kio au plus, lues en latin-1 et réencodées en UTF-8 par le pont.
  const tete =
    "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n" +
    `X-Ignore: ${"é".repeat(65_500)}\r\n`.repeat(98) +
    "\r\n";
  port.livrer(requete("exact"));
  emettreReponseDuPont(client, "r1", tete, corps);
  port.livrer(requete("octet-en-plus"));
  emettreReponseDuPont(client, "r2", tete, Buffer.concat([corps, Buffer.of(1)]));
  port.livrer(requete("annonce-excessive"));
  client.ingest("@VLT1 RSB r3 33554432\n");
  client.ingest("@VLT1 END r3\n");
  await apresLesPromesses();
  const rendus = new Map(port.postes.map((message) => [message.correlation, message]));
  const lireLaPage = await monterLeCadre(t, rendus);
  const page = await lireLaPage("/exact");
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("content-type"), "application/octet-stream");
  assert.ok(Buffer.from(await page.arrayBuffer()).equals(corps));
  for (const id of ["octet-en-plus", "annonce-excessive"]) {
    assert.equal(rendus.get(id)?.type, TYPES_RELAIS.refus);
    assert.equal(rendus.get(id)?.code, CODES_REFUS_COQUILLE.reponseHttpTropGrande);
    const refus = await lireLaPage(`/${id}`);
    assert.equal(refus.status, 504);
    assert.ok((await refus.text()).includes(CODES_REFUS_COQUILLE.reponseHttpTropGrande));
  }
});

test("une taille refusée, un délai ou une trame mal formée libère une des 32 places", async () => {
  for (const [motif, trames, code] of [
    ["taille", "@VLT1 RSB r1 33554432\n", CODES_REFUS_COQUILLE.reponseHttpTropGrande],
    ["délai", "", CODES_REFUS_COQUILLE.gesteRompu],
    ["trame", "@VLT1 RSB r1 9\n@VLT1 DAT r1 $\n", CODES_REFUS_COQUILLE.gesteRompu],
  ]) {
    const port = portDouble();
    const client = createSerialHttpClient({ send() {} });
    let demandes = 0;
    brancherLeRelaisDuWorker({
      port,
      sessionCourante: () => ({
        requeteHttp(methode, chemin, reglages) {
          demandes += 1;
          return client.request(methode, chemin, {
            ...reglages,
            timeoutMs: demandes === 1 && motif === "délai" ? 5 : 500,
          });
        },
      }),
    });
    try {
      for (let rang = 1; rang <= RELAIS_EN_VOL_MAXIMUM; rang += 1) port.livrer(requete(`q${rang}`));
      port.livrer(requete("plein"));
      assert.equal(port.postes[0]?.code, CODES_REFUS_COQUILLE.tropDeRequetes, motif);
      assert.doesNotThrow(() => client.ingest(trames), motif);
      await apresLesPromesses();
      assert.equal(port.postes.find(({ correlation }) => correlation === "q1")?.code, code, motif);
      port.livrer(requete("admis"));
      assert.equal(demandes, RELAIS_EN_VOL_MAXIMUM + 1, motif);
      port.livrer(requete("de-nouveau-plein"));
      assert.equal(port.postes.at(-1)?.code, CODES_REFUS_COQUILLE.tropDeRequetes, motif);
    } finally {
      for (let rang = 1; rang <= demandes; rang += 1) client.ingest(`@VLT1 ERR r${rang} 7 arrêt\n`);
    }
  }
});
