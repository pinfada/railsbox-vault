import assert from "node:assert/strict";
import { after, test } from "node:test";

import {
  bootEtVerifier,
  boucleOrdonnancement,
  MOTIF_DE_SESSION_FERMEE,
} from "../../src/vm/boot-de-reference.mjs";
import { CLE_DE_TEST } from "../../src/vm/cle-de-volume.mjs";
import { ouvrirInstantanePourReprise } from "../../src/vm/instantane-du-boot.mjs";
import { generationJournalName, temoinSequenceName } from "../../src/vm/opfs-sync-access.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-volume-ouverture.mjs";
import { libererVolume } from "../../src/vm/opfs-volume-registry.mjs";
import { createReferenceGuestSession } from "../../src/vm/reference-guest-session.mjs";
import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { CODE_REQUETE_RETENUE } from "../../src/vm/serial-http-client.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";

after(() => boucleOrdonnancement.retirer());

const VOLUME = "notes";
const VOISIN = "notes.instantane";
const TAILLE = 4096;
const EMPREINTE = new Uint8Array(32).fill(3);
const ETAT = Uint8Array.of(1, 2, 3);
const REPONSE = "HTTP/1.1 200 OK\r\n\r\n{}";
const VIDE = new Uint8Array();
const ARTEFACTS = {
  wasm: VIDE,
  bios: VIDE,
  vgaBios: VIDE,
  kernel: VIDE,
  initrd: VIDE,
  rootfs: VIDE,
};
const tour = () => new Promise((resoudre) => setImmediate(resoudre));

/** Avance les seuls délais de capture. Le pont, v86 et la garde de démarrage gardent leur cadence. */
function horlogeDeRepos(t) {
  const timers = new Map();
  const poser = globalThis.setTimeout;
  const annuler = globalThis.clearTimeout;
  t.mock.method(globalThis, "setTimeout", (rappel, ms, ...args) => {
    if (ms !== 4_000) return poser(rappel, ms, ...args);
    const id = Symbol();
    timers.set(id, rappel);
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => {
    if (!timers.delete(id) && typeof id !== "symbol") annuler(id);
  });
  return {
    enAttente: () => timers.size,
    async reposer() {
      for (const [id, rappel] of [...timers]) {
        if (timers.delete(id)) rappel();
      }
      await tour();
    },
  };
}

function installerOpfs(t, store, lireInstantane) {
  const dossier = {
    async getFileHandle(nom, { create }) {
      if (!create && store.sizeOf(nom) === 0) throw new DOMException("absent", "NotFoundError");
      return {
        getFile: async () => ({ size: store.sizeOf(nom) }),
        async createSyncAccessHandle() {
          const handle = await store.openHandle(nom);
          if (nom === VOISIN && lireInstantane) {
            const lire = handle.read;
            handle.read = (...args) => lireInstantane(lire, ...args);
          }
          return handle;
        },
      };
    },
    async removeEntry(nom) {
      store.resize(nom, 0);
    },
  };
  const globals = {
    WorkerGlobalScope: class {
      static [Symbol.hasInstance]() {
        return true;
      }
    },
    navigator: {
      onLine: true,
      storage: { getDirectory: async () => ({ getDirectoryHandle: async () => dossier }) },
    },
  };
  for (const [nom, valeur] of Object.entries(globals)) {
    const avant = Object.getOwnPropertyDescriptor(globalThis, nom);
    Object.defineProperty(globalThis, nom, { configurable: true, value: valeur });
    t.after(() => {
      if (avant === undefined) delete globalThis[nom];
      else Object.defineProperty(globalThis, nom, avant);
    });
  }
}

/** Émulateur et Rails simulés. Le client série, le disque, le scellement et le fichier sont réels. */
function emulateur(banc) {
  class Ide {}
  return class {
    constructor({ hdb }) {
      banc.adapter = hdb;
      const slave = Object.assign(new Ide(), { buffer: hdb });
      this.v86 = { cpu: { devices: { ide: { primary: { master: new Ide(), slave } } } } };
    }

    add_listener(_evenement, recevoir) {
      banc.emettre = (texte) => {
        for (const octet of new TextEncoder().encode(texte)) recevoir(octet);
      };
    }

    run() {
      banc.gestes.push("run");
      banc.actif = true;
      if (banc.reprise !== null) banc.reprise.resolve();
      if (banc.parametres !== null) banc.emettre("@VLT1 LOG pont serie pret\n");
    }

    async stop() {
      if (banc.actif) await banc.arret?.promise;
      banc.actif = false;
      banc.gestes.push("stop");
    }

    async save_state() {
      banc.gestes.push("capture");
      banc.entreeCapture.resolve({
        actif: banc.actif,
        quiesce: banc.adapter.status().quiesce,
        enAttente: banc.backend.generation.enAttente,
      });
      if (banc.pauseCapture !== null) await banc.pauseCapture.promise;
      return ETAT.slice().buffer;
    }

    async restore_state(etat) {
      assert.deepEqual(new Uint8Array(etat), ETAT);
      banc.gestes.push("restaure");
    }

    serial0_send(ligne) {
      banc.trames.push(ligne);
      const [, verbe, id] = ligne.trim().split(" ");
      if (ligne === "@VLP2 INIT\n") banc.emettre("@VLP2 PRET\n");
      if (ligne.startsWith("@VLP2 =")) banc.emettre("@VLP2 NOMS W10=\n");
      if (ligne === "@VLP2 FIN\n") banc.emettre("@VLP2 OK\n");
      if (verbe === "FIN" && banc.actif && !banc.retenirReponse) repondre(banc, id);
    }
  };
}

function repondre(banc, id) {
  banc.emettre(
    `@VLT1 RSB ${id} ${REPONSE.length}\n@VLT1 DAT ${id} ${btoa(REPONSE)}\n@VLT1 END ${id}\n`,
  );
}

function environnement(t, lireInstantane) {
  const horloge = horlogeDeRepos(t);
  const store = createSyncAccessStore();
  installerOpfs(t, store, lireInstantane);
  return { horloge, store };
}

async function demarrer(t, options = {}, { horloge, store } = environnement(t)) {
  const banc = {
    gestes: [],
    trames: [],
    parametres: options.parametres ?? null,
    entreeCapture: Promise.withResolvers(),
    reprise: null,
    pauseCapture: null,
    retenirReponse: false,
    arret: null,
  };
  const ouvrir = ({ journal } = {}) =>
    openOpfsVolume({
      name: VOLUME,
      size: TAILLE,
      cle: CLE_DE_TEST,
      journal,
      openHandle: store.openHandle,
    });
  const session = await bootEtVerifier({
    capturerInstantane: true,
    garderLaSessionOuverte: true,
    volume: VOLUME,
    manifest: { app: { id: "notes" }, runtime: { version: "1.0.0" } },
    expected: {},
    bootTimeoutMs: 1_000,
    cmdline: "console=ttyS0",
    runtimeBundle: {
      V86: emulateur(banc),
      artifacts: { ...ARTEFACTS, rootfs: VIDE.slice() },
      empreinteImage: EMPREINTE,
    },
    ouvrirLeVolumeDuGuest: async ({ journal }) => {
      banc.backend = await ouvrir({ journal });
      return banc.backend;
    },
    ...options,
  });
  t.after(() => {
    banc.arret?.resolve();
    banc.pauseCapture?.resolve();
    if (!banc.abandonne) return session.fermer({ capturer: false });
  });
  return Object.assign(banc, { horloge, store, session, ouvrir });
}

async function capturer(banc) {
  banc.reprise = Promise.withResolvers();
  await banc.horloge.reposer();
  await banc.reprise.promise;
  await tour();
}

function abandonner(banc) {
  banc.abandonne = true;
  for (const nom of [VOLUME, generationJournalName(VOLUME), temoinSequenceName(VOLUME)]) {
    banc.store.abandon(nom);
  }
  // Un nouveau Worker aurait son propre registre des volumes ouverts.
  libererVolume(VOLUME);
}

test(
  "une capture au repos remplace l'instantané que le support refuse toujours de lire",
  { timeout: 2_000 },
  async (t) => {
    let ancienneCapture;
    let refus = 0;
    const contexte = environnement(t, (lire, ...args) => {
      if (ancienneCapture?.equals(Buffer.from(contexte.store.snapshot(VOISIN)))) {
        refus += 1;
        return 2 ** 32 - 5; // FILE_ERROR_ACCESS_DENIED rendu par Chromium.
      }
      return lire(...args);
    });
    const initial = await demarrer(t, {}, contexte);
    await capturer(initial);
    await initial.session.fermer({ capturer: false });
    ancienneCapture = Buffer.from(contexte.store.snapshot(VOISIN));

    const aFroid = await demarrer(t, { reprendreParInstantane: true }, contexte);
    assert.equal(aFroid.session.usedSnapshot, false);
    assert.equal(aFroid.session.instantane.motif, "VAULT_STORAGE_SUPPORT_FAILURE");
    assert.equal(refus, 1, "le démarrage à froid suit le premier refus de lecture");
    assert.deepEqual(Buffer.from(contexte.store.snapshot(VOISIN)), ancienneCapture);

    await capturer(aFroid);
    await aFroid.session.fermer({ capturer: false });
    assert.notDeepEqual(Buffer.from(contexte.store.snapshot(VOISIN)), ancienneCapture);

    const suivant = await demarrer(t, { reprendreParInstantane: true }, contexte);
    assert.equal(suivant.session.usedSnapshot, true);
    assert.ok(suivant.gestes.includes("restaure"));
    assert.equal(refus, 1, "la lecture refusée ne se répète pas après le remplacement");
  },
);

test(
  "une écriture acquittée après un démarrage à froid périme l'instantané conservé",
  { timeout: 2_000 },
  async (t) => {
    let interrompre = false;
    const contexte = environnement(t, (lire, ...args) => {
      if (interrompre) {
        interrompre = false;
        throw new DOMException("Lecture interrompue.", "AbortError");
      }
      return lire(...args);
    });
    const initial = await demarrer(t, {}, contexte);
    await capturer(initial);
    await initial.session.fermer({ capturer: false });
    const ancien = contexte.store.snapshot(VOISIN);

    interrompre = true;
    const options = { reprendreParInstantane: true };
    const aFroid = await demarrer(t, options, contexte);
    assert.equal(aFroid.session.usedSnapshot, false);
    assert.equal(aFroid.session.instantane.motif, "AbortError");
    assert.deepEqual(contexte.store.snapshot(VOISIN), ancien);

    const donnees = new Uint8Array(512).fill(7);
    await new Promise((resoudre) => aFroid.adapter.set(0, donnees, resoudre));
    await new Promise((resoudre, rejeter) => aFroid.adapter.flush(resoudre, rejeter));
    abandonner(aFroid);
    assert.deepEqual(contexte.store.snapshot(VOISIN), ancien);

    const suivant = await demarrer(t, options, contexte);
    assert.equal(suivant.session.usedSnapshot, false, "la mémoire périmée ne doit pas servir");
    assert.equal(suivant.session.instantane.motif, "VAULT_INSTANTANE_ECART_GENERATION");
    assert.ok(suivant.session.instantane.generation > aFroid.session.instantane.generation);
    assert.equal(contexte.store.sizeOf(VOISIN), 0);
    assert.deepEqual(await suivant.backend.read(0, donnees.byteLength), donnees);
  },
);

test(
  "la première réponse Rails déclenche une capture VLTSNP02 réutilisable après une coupure",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    assert.equal(banc.store.sizeOf(VOISIN), 0);
    assert.equal(banc.horloge.enAttente(), 1);
    await capturer(banc);
    assert.deepEqual(await banc.entreeCapture.promise, {
      actif: false,
      quiesce: true,
      enAttente: false,
    });
    assert.equal(new TextDecoder().decode(banc.store.snapshot(VOISIN).subarray(0, 8)), "VLTSNP02");
    assert.equal(banc.adapter.status().quiesce, false);
    assert.equal(banc.horloge.enAttente(), 0);
    abandonner(banc);
    const backend = await banc.ouvrir();
    try {
      const instantane = await ouvrirInstantanePourReprise({
        backend,
        volume: VOLUME,
        empreinteImage: EMPREINTE,
      });
      assert.equal(instantane.utilise, true);
      assert.deepEqual(instantane.etat, ETAT);
    } finally {
      await backend.close();
    }
  },
);

test(
  "une requête en vol et une écriture récente reportent la capture, puis le journal est soldé",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    banc.retenirReponse = true;
    const reponse = banc.session.requeteHttp("POST", "/notes", { timeoutMs: 200 });
    reponse.catch(() => {});
    await tour();
    await banc.horloge.reposer();
    assert.deepEqual(banc.gestes, ["run"]);
    repondre(banc, "r3");
    assert.equal((await reponse).statut, 200);

    await new Promise((resoudre) => banc.adapter.set(0, new Uint8Array(512).fill(7), resoudre));
    await tour();
    assert.equal(banc.adapter.status().inFlight, 0);
    await banc.horloge.reposer();
    assert.deepEqual(banc.gestes, ["run"]);
    await capturer(banc);
    assert.deepEqual(await banc.entreeCapture.promise, {
      actif: false,
      quiesce: true,
      enAttente: false,
    });
    assert.equal((await banc.backend.read(0, 512))[0], 7);
  },
);

test("la barrière série bloque les trames jusqu'à sa levée", async (t) => {
  const banc = { gestes: [], trames: [], reprise: null, parametres: null, retenirReponse: true };
  const session = createReferenceGuestSession({
    V86: emulateur(banc),
    artifacts: { ...ARTEFACTS, rootfs: VIDE.slice() },
    journal: new BlockJournal(),
    appAdapter: {},
    cmdline: "console=ttyS0",
  });
  await session.boot();
  t.after(() => session.stop());
  assert.equal(session.retenirLesRequetesAuRepos(), true);
  await assert.rejects(session.request("GET", "/notes", { timeoutMs: 20 }), {
    code: CODE_REQUETE_RETENUE,
  });
  assert.deepEqual(banc.trames, []);
  session.libererLesRequetes();
  banc.retenirReponse = false;
  assert.equal((await session.request("GET", "/notes", { timeoutMs: 20 })).statut, 200);
});

for (const echec of [false, true]) {
  test(
    `les requêtes attendent la reprise de la VM (${echec ? "capture en échec" : "capture réussie"})`,
    { timeout: 2_000 },
    async (t) => {
      const banc = await demarrer(t);
      const arret = Promise.withResolvers();
      banc.arret = arret;
      banc.pauseCapture = Promise.withResolvers();
      await banc.horloge.reposer();
      assert.deepEqual(banc.gestes, ["run"], "la suspension de v86 doit être attendue");
      assert.equal(banc.adapter.status().quiesce, false);

      const tramesAvant = banc.trames.length;
      const requete = banc.session.requeteHttp("GET", "/notes", { timeoutMs: 200 });
      requete.catch(() => {});
      await tour();
      assert.equal(banc.trames.length, tramesAvant);
      arret.resolve();
      await banc.entreeCapture.promise;

      if (echec) banc.pauseCapture.reject(new Error("save_state a échoué"));
      else banc.pauseCapture.resolve();
      assert.equal((await requete).statut, 200);
      assert.equal(banc.actif, true);
      assert.equal(banc.adapter.status().quiesce, false);
      assert.equal(banc.store.sizeOf(VOISIN) > 0, !echec);
    },
  );
}

test(
  "une nouvelle réponse sur la même séquence et génération ne recapture pas",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    await banc.session.requeteHttp("GET", "/notes");
    assert.equal(banc.horloge.enAttente(), 1);
    await capturer(banc);
    await banc.session.requeteHttp("POST", "/sans-mutation");
    await banc.horloge.reposer();
    assert.equal(banc.gestes.filter((geste) => geste === "capture").length, 1);
    assert.equal(banc.horloge.enAttente(), 0);

    await banc.backend.write(0, new Uint8Array(512).fill(9));
    await banc.backend.flush();
    await banc.session.requeteHttp("POST", "/notes");
    await capturer(banc);
    assert.equal(banc.gestes.filter((geste) => geste === "capture").length, 2);
  },
);

test(
  "une capture refusée avant la quiescence libère la VM et le trafic",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    await banc.backend.write(0, new Uint8Array(512).fill(5));
    await banc.session.requeteHttp("POST", "/notes");
    t.mock.method(banc.backend.generation, "valider", async () => {});
    await capturer(banc);
    assert.equal(banc.backend.generation.enAttente, true);
    assert.equal(banc.gestes.includes("capture"), false);
    assert.equal(banc.store.sizeOf(VOISIN), 0);
    assert.equal((await banc.session.requeteHttp("GET", "/notes")).statut, 200);
  },
);

test("après une expiration HTTP, la session continue sans capturer un échange incertain", async (t) => {
  const banc = await demarrer(t);
  banc.retenirReponse = true;
  await assert.rejects(
    banc.session.requeteHttp("POST", "/notes", { timeoutMs: 5 }),
    /aucune réponse/,
  );
  banc.retenirReponse = false;
  assert.equal((await banc.session.requeteHttp("GET", "/notes")).statut, 200);
  assert.equal(banc.horloge.enAttente(), 0);
  assert.equal(await banc.session.fermer(), null);
});

for (const options of [
  { capturerInstantane: false },
  { capturerInstantane: 1 },
  { capturerInstantane: undefined },
  {
    parametres: {
      declarations: [{ nom: "CLE_LOCALE", mode: "genere" }],
      obtenirValeurs: async () => ({}),
    },
  },
]) {
  const nom = options.parametres ? "paramètres privés" : String(options.capturerInstantane);
  test(`aucune capture au repos ni à la fermeture avec ${nom}`, { timeout: 2_000 }, async (t) => {
    const banc = await demarrer(t, options);
    await banc.session.requeteHttp("POST", "/notes");
    assert.equal(banc.horloge.enAttente(), 0);
    assert.equal(await banc.session.fermer(), null);
    assert.equal(banc.store.sizeOf(VOISIN), 0);
    assert.equal(banc.gestes.includes("capture"), false);
  });
}

test("la fermeture annule une minuterie déjà armée", async (t) => {
  const banc = await demarrer(t);
  assert.equal(banc.horloge.enAttente(), 1);
  await banc.session.fermer({ capturer: false });
  assert.equal(banc.horloge.enAttente(), 0);
  await banc.horloge.reposer();
  assert.equal(banc.gestes.includes("capture"), false);
});

for (const capturerALaFermeture of [true, false]) {
  test(
    `la fermeture (capturer=${capturerALaFermeture}) attend la capture en cours`,
    { timeout: 2_000 },
    async (t) => {
      const banc = await demarrer(t);
      banc.pauseCapture = Promise.withResolvers();
      await banc.horloge.reposer();
      await banc.entreeCapture.promise;

      const tramesAvant = banc.trames.length;
      const requete = banc.session.requeteHttp("POST", "/notes");
      const rejet = assert.rejects(requete, { message: MOTIF_DE_SESSION_FERMEE });
      const fermeture = banc.session.fermer({ capturer: capturerALaFermeture });
      assert.equal(banc.session.fermer(), fermeture);
      await tour();
      assert.deepEqual(banc.gestes, ["run", "stop", "stop", "capture"]);
      assert.equal(banc.adapter.status().quiesce, true);

      banc.pauseCapture.resolve();
      const rapport = await fermeture;
      await rejet;
      assert.equal(banc.trames.length, tramesAvant);
      assert.equal(banc.horloge.enAttente(), 0);
      assert.equal(banc.actif, false);
      assert.equal(rapport?.capture ?? false, capturerALaFermeture);
      assert.equal(
        banc.gestes.filter((geste) => geste === "capture").length,
        capturerALaFermeture ? 2 : 1,
      );
    },
  );
}

test(
  "le verrouillage attend une requête HTTP en vol, bloque les suivantes et capture l'instantané",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    banc.retenirReponse = true;
    const enVol = banc.session.requeteHttp("GET", "/vault.css", { timeoutMs: 500 });
    await tour();
    const fermeture = banc.session.fermer({ capturer: true });
    await assert.rejects(banc.session.requeteHttp("GET", "/vault.js"), {
      message: MOTIF_DE_SESSION_FERMEE,
    });
    await tour();
    assert.equal(banc.gestes.includes("capture"), false);

    repondre(banc, "r3");
    assert.equal((await enVol).statut, 200);
    const rapport = await fermeture;
    assert.equal(rapport?.capture, true);
    assert.equal(new TextDecoder().decode(banc.store.snapshot(VOISIN).subarray(0, 8)), "VLTSNP02");
  },
);

test(
  "le verrouillage renonce à capturer si une requête en vol expire pendant le drain",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    banc.retenirReponse = true;
    const enVol = banc.session.requeteHttp("POST", "/notes", { timeoutMs: 25 });
    const rejet = assert.rejects(enVol, /aucune réponse/);
    await tour();
    const rapport = await banc.session.fermer({ capturer: true });
    await rejet;
    assert.equal(rapport, null);
    assert.equal(banc.store.sizeOf(VOISIN), 0);
  },
);

test(
  "le verrouillage ne se bloque pas si une requête en vol dépasse le délai de drain",
  { timeout: 2_000 },
  async (t) => {
    const banc = await demarrer(t);
    banc.retenirReponse = true;
    const enVol = banc.session.requeteHttp("GET", "/notes", { timeoutMs: 500 });
    enVol.catch(() => {});
    await tour();
    const rapport = await banc.session.fermer({ capturer: true, delaiDrainMs: 20 });
    assert.equal(rapport, null);
    assert.equal(banc.store.sizeOf(VOISIN), 0);
  },
);
