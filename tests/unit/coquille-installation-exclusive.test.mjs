import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { installerSiNecessaire } from "../../src/coquille/application-de-reference.mjs";
import { daterCreationContinue } from "../../src/vm/opfs-creation-continue.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-block-backend.mjs";
import { writeVolumeManifest } from "../../src/vm/opfs-volume-open.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";
import { verserFluxDansVolume } from "../../src/vm/versement-de-disque.mjs";

const CLE = new Uint8Array(32).fill(17);
const GRAINE = new Uint8Array(8192).fill(91);
const DESCRIPTEUR = {
  runtime: { version: "0.1.0" },
  application: { id: "exclusive", version: "1.0.0", schema: "1" },
  prefixeDesArtefacts: "/",
  graine: {
    nom: "graine",
    octets: GRAINE.length,
    disqueOctets: GRAINE.length,
    sha256: createHash("sha256").update(GRAINE).digest("hex"),
  },
};

test("#408 : le même handle reste exclusif du scellement jusqu'au manifeste", async () => {
  const store = createSyncAccessStore();
  let ouvertures = 0;
  let empreintes = 0;
  const openHandle = async (nom) => {
    if (nom === "application") ouvertures += 1;
    return store.openHandle(nom);
  };
  const rendu = await installerSiNecessaire({
    descripteur: DESCRIPTEUR,
    cleDeVolume: async () => CLE.slice(),
    observer: async () => ({ present: false }),
    libererLaPlace: async () => {},
    revoquer: async () => {},
    openHandle,
    ouvrir: async (options) => {
      const backend = await openOpfsVolume({ ...options, openHandle });
      const empreinte = backend.empreinteDuFichier.bind(backend);
      backend.empreinteDuFichier = () => {
        empreintes += 1;
        return empreinte();
      };
      return backend;
    },
    verser: (backend, url, options) =>
      verserFluxDansVolume(backend, url, {
        ...options,
        recuperer: async () => new Response(GRAINE),
      }),
    dater: async (options) => {
      assert.equal(store.isOpen("application"), true, "aucune fenêtre avant la racine");
      return daterCreationContinue(options);
    },
    inscrire: async () => {
      assert.equal(store.isOpen("application"), true, "exclusivité jusqu'au manifeste");
      await assert.rejects(store.openHandle("application"), { name: "NoModificationAllowedError" });
    },
  });
  assert.equal(rendu.installee, true);
  assert.equal(ouvertures, 1);
  assert.equal(empreintes, 0, "les relectures complètes ne servent plus de liaison");
  assert.equal(store.isOpen("application"), false);
});

async function naissance(store, supplement = {}) {
  return openOpfsVolume({
    name: "continue",
    size: GRAINE.length,
    cle: CLE,
    openHandle: store.openHandle,
    transactionnel: false,
    clotureParDatation: true,
    datationContinue: true,
    ...supplement,
  });
}

test("#408 : les deux compteurs vivants sont publiés puis repris exactement", async () => {
  const store = createSyncAccessStore();
  const backend = await naissance(store);
  let apres;
  try {
    await backend.write(0, GRAINE);
    const avant = backend.scellementsCumules;
    await daterCreationContinue({ backend });
    apres = backend.scellementsCumules;
    assert.equal(apres.volume, avant.volume + 3, "région, racine et témoin");
    assert.equal(apres.journal, avant.journal, "aucune entrée de journal ajoutée");
    await assert.rejects(daterCreationContinue({ backend }), {
      code: "VAULT_STORAGE_CREATION_NON_CONFIRMEE",
    });
  } finally {
    await backend.close();
  }
  const rouvert = await naissance(store, { transactionnel: true });
  try {
    assert.deepEqual(rouvert.scellementsCumules, { ...apres, volume: apres.volume + 3 });
    assert.deepEqual(await rouvert.read(0, GRAINE.length), GRAINE);
    await assert.rejects(daterCreationContinue({ backend: rouvert }), {
      code: "VAULT_STORAGE_CREATION_NON_CONFIRMEE",
    });
  } finally {
    await rouvert.close();
  }
  const existant = await naissance(store);
  try {
    await assert.rejects(daterCreationContinue({ backend: existant }), {
      code: "VAULT_STORAGE_CREATION_NON_CONFIRMEE",
    });
  } finally {
    await existant.close();
  }
});

for (const supplement of [
  { transactionnel: true },
  { clotureParDatation: false },
  { datationContinue: false },
]) {
  test(`#408 : pas de capacité de datation hors du protocole ${JSON.stringify(supplement)}`, async () => {
    const backend = await naissance(createSyncAccessStore(), supplement);
    try {
      await assert.rejects(daterCreationContinue({ backend }), {
        code: "VAULT_STORAGE_CREATION_NON_CONFIRMEE",
      });
    } finally {
      await backend.close();
    }
  });
}

test("#408 : un handle fermé ne date jamais le fichier rouvert par un tiers", async () => {
  const store = createSyncAccessStore();
  const backend = await naissance(store);
  await backend.close();
  const tiers = await store.openHandle("continue");
  const avant = store.snapshot("continue.gen");
  try {
    await assert.rejects(daterCreationContinue({ backend }));
    assert.deepEqual(store.snapshot("continue.gen"), avant, "aucune racine écartée");
  } finally {
    tiers.close();
  }
});

test("#408 : une barrière refusée ne retire aucune racine", async () => {
  const store = createSyncAccessStore();
  const backend = await naissance(store);
  const avant = store.snapshot("continue.gen");
  store.starve("continue");
  try {
    await assert.rejects(daterCreationContinue({ backend }));
    assert.deepEqual(store.snapshot("continue.gen"), avant);
  } finally {
    await backend.close();
  }
});

/** Chaque écriture, troncature et barrière réelle peut échouer ; aucun geste ultérieur ne réussit. */
async function installationCoupee(coupure = Infinity) {
  const store = createSyncAccessStore();
  const gestes = [];
  const openHandle = async (nom) => {
    const handle = await store.openHandle(nom);
    return new Proxy(handle, {
      get(cible, propriete) {
        if (!["write", "truncate", "flush"].includes(propriete)) return cible[propriete];
        return (...args) => {
          gestes.push(`${nom}:${propriete}`);
          if (gestes.length >= coupure) throw new DOMException("coupure", "QuotaExceededError");
          return cible[propriete](...args);
        };
      },
    });
  };
  let erreur;
  try {
    await installerSiNecessaire({
      descripteur: DESCRIPTEUR,
      cleDeVolume: async () => CLE.slice(),
      observer: async () => ({ present: false }),
      libererLaPlace: async () => {},
      revoquer: async () => {},
      openHandle,
      ouvrir: (options) => openOpfsVolume({ ...options, openHandle }),
      verser: (backend, url, options) =>
        verserFluxDansVolume(backend, url, {
          ...options,
          recuperer: async () => new Response(GRAINE),
        }),
      inscrire: (nom, manifeste) =>
        writeVolumeManifest(nom, manifeste, {
          removeFile: async () => {},
          writeFile: async (nom, octets) => {
            const handle = await openHandle(nom);
            try {
              handle.truncate(0);
              handle.write(octets, { at: 0 });
              handle.flush();
            } finally {
              handle.close();
            }
          },
        }),
    });
  } catch (cause) {
    erreur = cause;
  }
  return { store, gestes, erreur };
}

test("#408 : matrice de coupures jusqu'à la barrière du manifeste", async (t) => {
  const temoin = await installationCoupee();
  assert.equal(temoin.erreur, undefined);
  t.diagnostic(`${temoin.gestes.length} coupures sur écritures, troncatures et barrières`);
  for (let coupure = 1; coupure <= temoin.gestes.length; coupure += 1) {
    const { store, erreur } = await installationCoupee(coupure);
    assert.ok(erreur, `coupure ${coupure} : ${temoin.gestes[coupure - 1]}`);
    for (const nom of [
      "application",
      "application.gen",
      "application.temoin",
      "application.manifest",
    ]) {
      assert.equal(store.isOpen(nom), false, `${nom} : le handle est rendu sur refus`);
    }
    // Le double conserve les écritures non flushées : à la dernière barrière, le manifeste
    // complet peut donc survivre. Il ne désigne alors QUE la graine complète déjà datée.
    const manifeste = store.snapshot("application.manifest");
    if (manifeste.length > 0) {
      const backend = await openOpfsVolume({
        name: "application",
        cle: CLE,
        openHandle: store.openHandle,
      });
      try {
        assert.deepEqual(await backend.read(0, GRAINE.length), GRAINE);
      } finally {
        await backend.close();
      }
    }
  }
});

test("#408 : une barrière en vol retient le journal de naissance et le handle", async () => {
  const store = createSyncAccessStore();
  const backend = await naissance(store);
  const avant = store.snapshot("continue.gen");
  store.blockFlush("continue");
  const datation = daterCreationContinue({ backend });
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(store.isFlushPending("continue"), true);
    assert.equal(store.isOpen("continue"), true);
    assert.deepEqual(store.snapshot("continue.gen"), avant);
  } finally {
    store.releaseFlush("continue");
    await datation;
    await backend.close();
  }
});
