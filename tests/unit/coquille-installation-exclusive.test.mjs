import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { installerSiNecessaire } from "../../src/coquille/application-de-reference.mjs";
import { daterLaCreation, openOpfsVolume } from "../../src/vm/opfs-block-backend.mjs";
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
      return daterLaCreation({ ...options, openHandle });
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
