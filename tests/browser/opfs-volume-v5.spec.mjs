import { expect, test } from "../support/test.mjs";
import { STORAGE_ERROR_CODES as CODES } from "../../src/vm/storage-errors.mjs";

const BANC = "/__preuve-opfs-v5";
const WORKER = `${BANC}.mjs`;
const PROGRAMME = `
import { openOpfsVolume } from "/src/vm/opfs-volume-ouverture.mjs";
import { openOpfsSyncAccess, removeOpfsVolume, statOpfsVolume } from "/src/vm/opfs-sync-access.mjs";
import { exporterVolumeV5, restaurerVolumeV5 } from "/src/vm/archive-volume-v5.mjs";
import { migrerVolumeV4VersV5 } from "/src/vm/migration-v5.mjs";

const cle = new Uint8Array(32).fill(27);
const size = 17 * 512;

async function ecrire(name, formatVersion) {
  const volume = await openOpfsVolume({ name, size, cle, formatVersion });
  try {
    await volume.write(512, Uint8Array.of(42, 67, 87));
    await volume.write(size - 1, Uint8Array.of(99));
    await volume.flush();
  } finally {
    await volume.close();
  }
}

async function verifier(name, formatVersion) {
  const volume = await openOpfsVolume({ name, cle, formatVersion });
  try {
    return {
      debut: Array.from(await volume.read(510, 6)),
      fin: Array.from(await volume.read(size - 2, 2)),
      milieuBlanc: (await volume.read(1024, 512)).every((octet) => octet === 0),
      identifiant: volume.identifiantVolume,
    };
  } finally {
    await volume.close();
  }
}

const actions = {
  async mesure({ formatVersion, repetitions }) {
    const ms = [];
    let scellements;
    for (let i = 0; i < repetitions; i += 1) {
      const name = "mesure-" + formatVersion + "-" + i;
      const debut = performance.now();
      const volume = await openOpfsVolume({ name, size: 512 * 1024 * 1024, cle, formatVersion });
      scellements = volume.scellementsCumules.volume;
      await volume.close();
      ms.push(performance.now() - debut);
      await removeOpfsVolume(name);
    }
    return { ms, scellements };
  },
  async exporter() {
    await ecrire("volume", 5);
    const morceaux = [];
    await exporterVolumeV5({ name: "volume", cle, write: (octets) => morceaux.push(octets) });
    const archive = new Uint8Array(await new Blob(morceaux).arrayBuffer());
    return { archive: Array.from(archive), source: await verifier("volume", 5) };
  },
  async restaurer({ archive }) {
    const absente = !(await statOpfsVolume("volume")).present;
    const octets = Uint8Array.from(archive);
    await restaurerVolumeV5({
      name: "volume", cle, byteLength: octets.length,
      read: (offset, longueur) => octets.subarray(offset, offset + longueur),
    });
    return { absente, destination: await verifier("volume", 5) };
  },
  async migrer() {
    await ecrire("source", 4);
    await migrerVolumeV4VersV5({ name: "source", cible: "cible", cle });
    return { source: await verifier("source", 4), cible: await verifier("cible", 5) };
  },
  async tronquer() {
    await ecrire("volume", 5);
    const handle = await openOpfsSyncAccess("volume.gen");
    try {
      handle.truncate(handle.getSize() - 1);
      handle.flush();
    } finally {
      handle.close();
    }
    const volume = await openOpfsVolume({ name: "volume", cle, formatVersion: 5 });
    await volume.close();
  },
};

globalThis.onmessage = async ({ data }) => {
  try {
    globalThis.postMessage({ resultat: await actions[data.action](data) });
  } catch (error) {
    globalThis.postMessage({ code: error.code ?? null, erreur: error.message });
  }
};
`;

async function banc(context, origine) {
  await context.route(`**${BANC}`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Banc OPFS v5</title>" }),
  );
  await context.route(`**${WORKER}`, (route) =>
    route.fulfill({ contentType: "application/javascript", body: PROGRAMME }),
  );
  const page = await context.newPage();
  await page.goto(origine ? `${origine}${BANC}` : BANC);
  return page;
}

function executer(page, action, parametres = {}) {
  return page.evaluate(
    ({ chemin, message }) =>
      new Promise((resolve, reject) => {
        const worker = new Worker(chemin, { type: "module" });
        worker.onmessage = ({ data }) => {
          worker.terminate();
          resolve(data);
        };
        worker.onerror = (error) => {
          worker.terminate();
          reject(new Error(error.message));
        };
        worker.postMessage(message);
      }),
    { chemin: WORKER, message: { ...parametres, action } },
  );
}

const CONTENU = { debut: [0, 0, 42, 67, 87, 0], fin: [0, 99], milieuBlanc: true };

test("OPFS v5 exporte et restaure sur une autre origine réelle", async ({ context }) => {
  const premiere = await banc(context);
  const origine = new URL(premiere.url());
  origine.hostname = "localhost";
  const seconde = await banc(context, origine.origin);
  expect(new URL(premiere.url()).origin).not.toBe(new URL(seconde.url()).origin);
  const exporte = await executer(premiere, "exporter");
  expect(exporte.erreur).toBeUndefined();
  expect(exporte.resultat.source).toMatchObject(CONTENU);
  const restauration = await executer(seconde, "restaurer", { archive: exporte.resultat.archive });
  expect(restauration.erreur).toBeUndefined();
  expect(restauration.resultat.absente).toBe(true);
  expect(restauration.resultat.destination).toMatchObject(CONTENU);
  expect(restauration.resultat.destination.identifiant).not.toBe(
    exporte.resultat.source.identifiant,
  );
});

test("OPFS migre un vrai v4 vers un v5 et relit les deux fichiers", async ({ context }) => {
  const page = await banc(context);
  const migration = await executer(page, "migrer");
  expect(migration.erreur).toBeUndefined();
  expect(migration.resultat.source).toMatchObject(CONTENU);
  expect(migration.resultat.cible).toMatchObject(CONTENU);
  expect(migration.resultat.source.identifiant).not.toBe(migration.resultat.cible.identifiant);
});

test("OPFS refuse une troncature de la carte par un code typé", async ({ context }) => {
  const page = await banc(context);
  const tronque = await executer(page, "tronquer");
  expect(tronque.code).toBe(CODES.generationCorrupt);
});

test("mesure la création réelle de 512 Mio sans sceller de secteur blanc", async ({
  context,
}, info) => {
  const page = await banc(context);
  const v5 = await executer(page, "mesure", { formatVersion: 5, repetitions: 3 });
  expect(v5.erreur).toBeUndefined();
  expect(v5.resultat.scellements).toBe(0);
  expect(v5.resultat.ms.every((ms) => ms > 0)).toBe(true);
  console.log("Création 512 Mio v5 (ms)", v5.resultat.ms);
  await info.attach("creation-v5-512-mio", {
    body: JSON.stringify(v5.resultat),
    contentType: "application/json",
  });
});
