import assert from "node:assert/strict";
import test from "node:test";

import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { CLE_DE_TEST } from "../../src/vm/cle-de-volume.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-block-backend.mjs";
import { STORAGE_ERROR_CODES } from "../../src/vm/storage-errors.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";
import { VolumeChiffre } from "../../src/vm/volume-chiffre.mjs";
import { SCELLEMENT_COMPLET_OFFSET } from "../../src/vm/volume-chiffre-format.mjs";

const NOM = "volume";
const TAILLE = 2049 * SECTOR_SIZE;
const IDENTIFIANT = "0123456789abcdef0123456789abcdef";

async function fabriquerVolume() {
  const support = createSyncAccessStore();
  const ecritures = [];
  const openHandle = async (nom) => {
    const handle = await support.openHandle(nom);
    if (nom !== NOM) return handle;
    return {
      ...handle,
      write(octets, { at }) {
        ecritures.push([at, octets.byteLength]);
        return handle.write(octets, { at });
      },
      flush() {
        ecritures.push("flush");
        handle.flush();
      },
    };
  };
  const options = { name: NOM, size: TAILLE, cle: CLE_DE_TEST, identifiantVolume: IDENTIFIANT };
  const volume = await openOpfsVolume({ ...options, openHandle });
  await volume.close();
  return { support, options, ecritures };
}

test("les lots OPFS réduisent les écritures avec exactement les mêmes octets et barrières", async (t) => {
  // Le même aléa de test dans les deux créations permet la comparaison binaire intégrale.
  let numero = 0;
  t.mock.method(crypto, "getRandomValues", (octets) => {
    new DataView(octets.buffer, octets.byteOffset, octets.byteLength).setUint32(0, ++numero);
    return octets;
  });
  const scellerTout = VolumeChiffre.prototype.scellerTout;
  const ancienLot = t.mock.method(VolumeChiffre.prototype, "scellerTout", function (generation) {
    return scellerTout.call(this, generation, { secteursParTour: 512 });
  });
  const ancien = await fabriquerVolume();
  ancienLot.mock.restore();

  numero = 0;
  const nouveau = await fabriquerVolume();
  for (const nom of [NOM, `${NOM}.gen`, `${NOM}.temoin`]) {
    assert.deepEqual(nouveau.support.snapshot(nom), ancien.support.snapshot(nom), nom);
  }
  assert.equal(ancien.ecritures.length, 15);
  assert.equal(nouveau.ecritures.length, 9);
  assert.deepEqual(
    nouveau.ecritures.filter((geste) => geste === "flush"),
    ["flush", "flush", "flush"],
  );
  assert.deepEqual(nouveau.ecritures.slice(-3), ["flush", [SCELLEMENT_COMPLET_OFFSET, 8], "flush"]);

  const rouvert = await openOpfsVolume({
    ...ancien.options,
    openHandle: ancien.support.openHandle,
  });
  try {
    assert.deepEqual(
      await rouvert.read(TAILLE - SECTOR_SIZE, SECTOR_SIZE),
      new Uint8Array(SECTOR_SIZE),
    );
  } finally {
    await rouvert.close();
  }
});

test("l’échec d’une écriture de lot laisse la création inachevée", async () => {
  const support = createSyncAccessStore();
  const options = { name: NOM, size: TAILLE, cle: CLE_DE_TEST, identifiantVolume: IDENTIFIANT };
  const openHandle = async (nom) => {
    const handle = await support.openHandle(nom);
    if (nom !== NOM) return handle;
    return {
      ...handle,
      write(octets, { at }) {
        return handle.write(at === 0 ? octets : octets.subarray(0, 1), { at });
      },
    };
  };
  await assert.rejects(() => openOpfsVolume({ ...options, openHandle }), {
    code: STORAGE_ERROR_CODES.partialWrite,
  });
  await assert.rejects(() => openOpfsVolume({ ...options, openHandle: support.openHandle }), {
    code: STORAGE_ERROR_CODES.volumeIncomplet,
  });
});
