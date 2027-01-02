import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash } from "node:crypto";
import { BlockJournal } from "../../src/vm/block-journal.mjs";
import {
  createReferenceGuestSession,
  RestaurationInstantaneRefusee,
} from "../../src/vm/reference-guest-session.mjs";
import {
  creerMagasinDArtefacts,
  DOSSIER_DU_MAGASIN,
  tranchesEtRacineSync,
} from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { bootEtVerifier, boucleOrdonnancement } from "../../src/vm/boot-de-reference.mjs";
import {
  capturerApresPointDeControle,
  demarrerLaSession,
  etatPresentDuVolume,
} from "../../src/vm/instantane-du-boot.mjs";
import { CODE_DELTA_PAQUET_TROP_GRAND } from "../../src/vm/instantane/delta-paquet.mjs";
import { capturerInstantane } from "../../src/vm/instantane-de-reprise.mjs";
import { supportInstantaneOpfs } from "../../src/vm/instantane/support-opfs.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-volume-ouverture.mjs";
import { CLE_DE_TEST } from "../../src/vm/cle-de-volume.mjs";

after(() => boucleOrdonnancement.retirer());

async function banc() {
  const octets = new Uint8Array(4096).fill(9);
  const sha = (v) => createHash("sha256").update(v).digest("hex");
  const morceau = {
    octets: octets.length,
    sha256: sha(octets),
    racine: tranchesEtRacineSync(octets, sha).racine,
  };
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await magasin.admettre({ ...morceau, octets });
  const paquet = await magasin.ouvrirLecture(morceau);
  const gestes = [];
  let hda;
  class Ide {
    constructor(buffer) {
      this.buffer = buffer;
      this.is_atapi = false;
    }
    ata_command() {}
    create_identify_packet() {}
    push_irq() {}
  }
  const appAdapter = { flush: (ack) => ack() };
  function V86(options) {
    hda = options.hda;
    this.v86 = { cpu: { devices: { ide: { primary: { master: new Ide(appAdapter) } } } } };
    this.add_listener = () => {};
    this.serial0_send = () => {};
    this.run = () => gestes.push("run");
    this.stop = () => gestes.push("stop");
    this.save_state = async () => {
      gestes.push("capture");
      return Uint8Array.of(hda.get_state()[2].length).buffer;
    };
  }
  const session = createReferenceGuestSession({
    V86,
    appAdapter,
    journal: new BlockJournal(),
    cmdline: "root=/dev/sda1",
    artifacts: {
      wasm: new Uint8Array(),
      bios: new Uint8Array(),
      vgaBios: new Uint8Array(),
      kernel: new Uint8Array(),
      initrd: new Uint8Array(),
      disqueSysteme: new Uint8Array(8192),
      planDisqueSysteme: { octets: 12288, paquet: { debut: 8192, octets: 4096 } },
      paquet,
    },
  });
  await session.boot();
  return { session, hda, gestes, primitives, morceau };
}

test("la session draine HDA après stop et avant save_state, callback IDE compris", async () => {
  const { session, hda, gestes, primitives } = await banc();
  const lire = primitives.lire;
  let terminer;
  primitives.lire = (...args) =>
    new Promise((suite) => {
      terminer = () => suite(lire(...args));
    });
  try {
    hda.get(8192, 512, () => gestes.push("IDE prêt"));
    const capture = session.capturer();
    await new Promise((suite) => setImmediate(suite));
    assert.deepEqual(gestes, ["run", "stop"]);
    terminer();
    assert.deepEqual(await capture, Uint8Array.of(0));
    assert.deepEqual(session.mesuresDuPaquet(), {
      deltaOctets: 0,
      cacheOctets: 4096,
      lectureDifferee: true,
    });
    assert.deepEqual(gestes, ["run", "stop", "IDE prêt", "capture"]);
  } finally {
    session.stop();
  }
});

test("une altération tardive arrête la session et refuse capture et nouvelles requêtes", async () => {
  const { session, hda, gestes, primitives } = await banc();
  primitives.lire = async () => 0;
  try {
    hda.get(8192, 512, () => assert.fail("octets altérés remis au guest"));
    await assert.rejects(session.capturer(), /intégrité/);
    assert.ok(gestes.includes("stop"));
    assert.ok(!gestes.includes("capture"));
    await assert.rejects(session.request("GET", "/up", { timeoutMs: 1 }), /intégrité/);
  } finally {
    session.stop();
  }
});

const VOLUME = "lecture-differee";
const EMPREINTE = new Uint8Array(32).fill(3);
const VOISIN = `${VOLUME}.instantane`;

function installerOpfs(
  t,
  { fichiers = new Map(), quota = Infinity, retraits = [], avantRetrait = async () => {} } = {},
) {
  const store = createSyncAccessStore();
  const dossier = {
    async getFileHandle(nom, { create }) {
      if (!create && store.sizeOf(nom) === 0) throw new DOMException("absent", "NotFoundError");
      return {
        getFile: async () => ({ size: store.sizeOf(nom) }),
        createSyncAccessHandle: () => store.openHandle(nom),
      };
    },
    async removeEntry(nom) {
      retraits.push(nom);
      await avantRetrait(nom);
      store.resize(nom, 0);
    },
    async getDirectoryHandle(nom) {
      if (nom !== DOSSIER_DU_MAGASIN) return dossier;
      return {
        entries: () => [...fichiers.keys()].map((nom) => [nom, { kind: "file" }]),
        removeEntry: async (nom) => fichiers.delete(nom),
      };
    },
  };
  const stockage = {
    getDirectory: async () => dossier,
    async estimate() {
      const usage = [...fichiers.values()].reduce((total, octets) => total + octets.length, 0);
      return { quota, usage };
    },
  };
  for (const [nom, valeur] of Object.entries({
    navigator: { onLine: true, storage: stockage },
    WorkerGlobalScope: class {
      static [Symbol.hasInstance]() {
        return true;
      }
    },
  })) {
    const avant = Object.getOwnPropertyDescriptor(globalThis, nom);
    Object.defineProperty(globalThis, nom, { configurable: true, value: valeur });
    t.after(() => {
      if (avant === undefined) delete globalThis[nom];
      else Object.defineProperty(globalThis, nom, avant);
    });
  }
  return store;
}

/** Même backend chiffré et même voisin d'instantané que pour une ouverture normale. */
function ouvrirVolume(store, journal) {
  return openOpfsVolume({
    name: VOLUME,
    size: 4096,
    cle: CLE_DE_TEST,
    journal,
    openHandle: store.openHandle,
  });
}

test("une capture au repos sans place refuse la capture et ne purge pas le paquet actif", async (t) => {
  const { session, hda, gestes, primitives, morceau } = await banc();
  const quota = [...primitives.fichiers.values()].reduce(
    (total, octets) => total + octets.length,
    0,
  );
  const store = installerOpfs(t, { fichiers: primitives.fichiers, quota });
  const backend = await ouvrirVolume(store, new BlockJournal());
  t.after(() => {
    session.stop();
    return backend.close();
  });
  const rapport = await capturerApresPointDeControle({
    session,
    backend,
    adapter: {
      status: () => ({ inFlight: 0, violations: 0 }),
      quiescer() {},
      reprendre() {},
    },
    volume: VOLUME,
    empreinteImage: EMPREINTE,
    reprendre: true,
  });
  assert.ok(primitives.fichiers.has(morceau.sha256), "le paquet encore lu doit rester disponible");
  assert.equal(rapport.capture, false);
  assert.equal(rapport.motif, "VAULT_INSTANTANE_CAPTURE_REFUSEE");
  assert.match(rapport.message, /espace estimé/);
  assert.equal(gestes.at(-1), "run");
  const suite = Promise.withResolvers();
  hda.get(8192, 512, suite.resolve);
  assert.deepEqual(await suite.promise, new Uint8Array(512).fill(9));
});

const PAGE = 4096;
const PAGES_ANCIENNES = 8193; // 32 Mio + une page dans la seconde partition.

async function rangerAncienInstantane(store) {
  const backend = await ouvrirVolume(store, new BlockJournal());
  const support = supportInstantaneOpfs(VOLUME);
  try {
    await capturerInstantane({
      scellement: backend.chiffre.scellement,
      volume: VOLUME,
      etatPresent: await etatPresentDuVolume(backend, EMPREINTE),
      etat: Uint8Array.of(1),
      support,
    });
  } finally {
    support.fermer();
    await backend.close();
  }
}

function ancienEmulateur(gestes, octets, apresRestauration = null) {
  return class {
    constructor({ hda }) {
      this.hda = hda;
      class Ide {}
      this.v86 = { cpu: { devices: { ide: { primary: { master: new Ide() } } } } };
    }
    add_listener(_evenement, recevoir) {
      this.recevoir = recevoir;
    }
    async restore_state(etat) {
      assert.equal(new Uint8Array(etat)[0], 1);
      this.restaurait = true;
      gestes.push("restaurer");
      const page = new Uint8Array(PAGE);
      const pages = apresRestauration
        ? []
        : Array.from({ length: PAGES_ANCIENNES }, (_, i) => [i + 1, page]);
      pages.unshift([0, page.fill(77)]);
      this.hda.set_state([octets, PAGE, pages]);
      apresRestauration?.();
    }
    run() {
      if (!this.restaurait) assert.equal(this.hda.deltaOctets(), 0);
      gestes.push(this.restaurait ? "run-restauré" : "run-à-froid");
    }
    stop() {}
    async destroy() {
      gestes.push("détruire");
    }
    serial0_send(ligne) {
      const [, verbe, id] = ligne.trim().split(" ");
      if (verbe !== "FIN") return;
      const corps =
        '{"status":"conforming","observed":{"record":{"id":1},"attachment":{"sha256":"ok"}}}';
      const http = `HTTP/1.1 200 OK\r\n\r\n${corps}`;
      for (const octet of new TextEncoder().encode(
        `@VLT1 RSB ${id} ${http.length}\n@VLT1 DAT ${id} ${btoa(http)}\n@VLT1 END ${id}\n`,
      ))
        this.recevoir(octet);
    }
  };
}

function optionsDeReprise(store, V86, octets) {
  const vide = new Uint8Array();
  return {
    volume: VOLUME,
    manifest: { app: { id: "notes" }, runtime: { version: "1.0.0" } },
    expected: { recordId: 1, attachmentSha256: "ok" },
    cmdline: "root=/dev/sda1",
    bootTimeoutMs: 1_000,
    reprendreParInstantane: true,
    ouvrirLeVolumeDuGuest: ({ journal }) => ouvrirVolume(store, journal),
    runtimeBundle: {
      V86,
      empreinteImage: EMPREINTE,
      artifacts: {
        wasm: vide,
        bios: vide,
        vgaBios: vide,
        kernel: vide,
        initrd: vide,
        disqueSysteme: new Uint8Array(octets),
        planDisqueSysteme: { octets, paquet: { debut: PAGE, octets: octets - PAGE } },
      },
    },
  };
}

test("un ancien instantané qui dépasse le budget du paquet est retiré puis le coffre boote à froid", async (t) => {
  const store = installerOpfs(t);
  await rangerAncienInstantane(store);
  assert.ok(store.sizeOf(VOISIN) > 0);
  const gestes = [];
  const octets = (PAGES_ANCIENNES + 1) * PAGE;
  const options = optionsDeReprise(store, ancienEmulateur(gestes, octets), octets);
  const reprise = await bootEtVerifier(options);
  assert.equal(reprise.conforming, true);
  assert.equal(reprise.usedSnapshot, false);
  assert.equal(reprise.instantane.motif, "VAULT_INSTANTANE_DELTA_PAQUET_TROP_GRAND");
  assert.equal(store.sizeOf(VOISIN), 0);
  assert.deepEqual(gestes, ["restaurer", "détruire", "run-à-froid"]);
  const suivante = await bootEtVerifier({
    ...options,
    runtimeBundle: {
      ...options.runtimeBundle,
      artifacts: { ...options.runtimeBundle.artifacts, disqueSysteme: new Uint8Array(octets) },
    },
  });
  assert.equal(suivante.conforming, true);
  assert.equal(suivante.instantane.motif, "absent");
  assert.deepEqual(gestes, ["restaurer", "détruire", "run-à-froid", "run-à-froid"]);
});

test("un refus de restore_state sur un instantané scellé ne bloque pas les réouvertures", async (t) => {
  const retraits = [];
  const store = installerOpfs(t, { retraits });
  const donnees = new Uint8Array(512).fill(42);
  const initial = await ouvrirVolume(store, new BlockJournal());
  try {
    await initial.write(0, donnees);
    await initial.flush();
  } finally {
    await initial.close();
  }
  await rangerAncienInstantane(store);
  const volumeAvant = store.snapshot(VOLUME);
  const gestes = [];
  const octets = 2 * PAGE;
  const refus = new Error("restore_state refuse après avoir modifié le HDA");
  const V86 = ancienEmulateur(gestes, octets, () => {
    throw refus;
  });

  const ouvertures = [];
  const echecs = [];
  for (let essai = 0; essai < 3; essai += 1) {
    const resultat = await bootEtVerifier(optionsDeReprise(store, V86, octets)).catch((erreur) => {
      echecs.push(erreur);
      return erreur.message;
    });
    ouvertures.push(resultat.conforming ? resultat.instantane.motif : resultat);
  }

  assert.deepEqual(ouvertures, [
    "La restauration a échoué. Rouvrez le coffre pour démarrer à froid.",
    "absent",
    "absent",
  ]);
  assert.equal(echecs[0].code, "VAULT_COQUILLE_INSTANTANE_LOCAL_ECARTE");
  assert.equal(store.sizeOf(VOISIN), 0);
  assert.deepEqual(
    gestes.filter((geste) => geste !== "détruire"),
    ["restaurer", "run-à-froid", "run-à-froid"],
  );
  assert.deepEqual(store.snapshot(VOLUME), volumeAvant);
  const backend = await ouvrirVolume(store, new BlockJournal());
  try {
    assert.deepEqual(await backend.read(0, donnees.length), donnees);
  } finally {
    await backend.close();
  }
});

test("un retrait lent conserve le verrou, puis son refus ferme le volume et garde la cause v86", async (t) => {
  const retraitCommence = Promise.withResolvers();
  const libererRetrait = Promise.withResolvers();
  const store = installerOpfs(t, {
    async avantRetrait(nom) {
      retraitCommence.resolve(nom);
      await libererRetrait.promise;
      throw new DOMException("Retrait refusé par le support", "NoModificationAllowedError");
    },
  });
  await rangerAncienInstantane(store);
  const voisinAvant = store.snapshot(VOISIN);
  const gestes = [];
  const octets = 2 * PAGE;
  const refus = new Error("Échec de restore_state");
  const V86 = ancienEmulateur(gestes, octets, () => {
    throw refus;
  });
  const ouverture = bootEtVerifier(optionsDeReprise(store, V86, octets)).catch((erreur) => erreur);

  const voisinRetire = await Promise.race([retraitCommence.promise, ouverture.then(() => null)]);
  await new Promise((suite) => setImmediate(suite));
  const verrouPendantRetrait = store.isOpen(VOLUME);
  libererRetrait.resolve();

  const erreur = await ouverture;
  assert.equal(voisinRetire, VOISIN);
  assert.equal(verrouPendantRetrait, true);
  assert.equal(erreur.code, "VAULT_STORAGE_BUSY");
  assert.notEqual(erreur.code, "VAULT_COQUILLE_INSTANTANE_LOCAL_ECARTE");
  assert.match(erreur.message, /Retrait refusé par le support/);
  assert.equal(erreur.cause, refus);
  assert.equal(store.isOpen(VOLUME), false);
  assert.deepEqual(store.snapshot(VOISIN), voisinAvant);
  assert.deepEqual(gestes, ["restaurer"]);
});

test("même avec un refus de budget, un HDA déjà modifié interdit le repli immédiat", async (t) => {
  const store = installerOpfs(t);
  await rangerAncienInstantane(store);
  const gestes = [];
  const octets = 2 * PAGE;
  const V86 = ancienEmulateur(gestes, octets, () => {
    throw Object.assign(new Error("Budget dépassé"), { code: CODE_DELTA_PAQUET_TROP_GRAND });
  });
  await assert.rejects(bootEtVerifier(optionsDeReprise(store, V86, octets)), /HDA.*intact/);
  assert.deepEqual(gestes, ["restaurer"]);
  assert.equal(store.sizeOf(VOISIN), 0);
});

async function verifierInstantaneConserve(t, code, distribue) {
  const store = installerOpfs(t);
  const voisin = Uint8Array.of(21, 42);
  const handle = await store.openHandle(VOISIN);
  handle.write(voisin);
  handle.close();
  const cause = Object.assign(new Error("Démarrage refusé"), { code });
  const erreurDeBoot = distribue
    ? new RestaurationInstantaneRefusee("Restauration refusée", { cause })
    : cause;
  const instantane = { utilise: true, distribue, etat: Uint8Array.of(1) };
  const gestes = [];
  const session = {
    async boot(options) {
      gestes.push(options ? "restaurer" : "booter à froid");
      if (options) throw erreurDeBoot;
    },
    async abandonnerRestauration() {
      gestes.push("abandonner");
    },
  };
  const resultat = await demarrerLaSession(session, instantane, VOLUME).catch((erreur) => erreur);
  assert.deepEqual(store.snapshot(VOISIN), voisin, "le voisin local reste intact");
  assert.equal(resultat, cause);
  assert.notEqual(resultat.code, "VAULT_COQUILLE_INSTANTANE_LOCAL_ECARTE");
  assert.equal(instantane.utilise, true);
  assert.deepEqual(gestes, ["restaurer"]);
}

test("une erreur de boot avant restore_state conserve l'instantané local", (t) =>
  verifierInstantaneConserve(t, CODE_DELTA_PAQUET_TROP_GRAND, false));

test("le delta trop grand d'un instantané distribué conserve le voisin local", (t) =>
  verifierInstantaneConserve(t, CODE_DELTA_PAQUET_TROP_GRAND, true));
