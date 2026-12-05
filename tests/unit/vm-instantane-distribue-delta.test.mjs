import assert from "node:assert/strict";
import test from "node:test";

import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { createFaultPlan } from "../../src/vm/fault-plan.mjs";
import { openMemoryVolume } from "../../src/vm/memory-block-backend.mjs";
import {
  BLOC_DU_DELTA,
  appliquerLeDelta,
  decoderLeDelta,
  encoderLeDelta,
} from "../../src/vm/instantane-distribue/delta.mjs";
import { creerEnregistreurDeDonnees } from "../../tools/instantane-distribue/enregistreur-de-donnees.mjs";
import { MARQUE_DISTRIBUEE } from "../../src/vm/instantane-distribue/liaison.mjs";

// LE DELTA du disque de données (#349, ADR 0058, décision 1 ; constat a du banc C-K P3).
//
// Le boot de fabrication écrit sur le disque de DONNÉES : journal ext4, secret, base. Ces blocs sont
// dans la mémoire de l'instantané — le cache de pages du guest les tient pour écrits. Dans le
// navigateur, `hdb` est le volume OPFS chiffré, pas un tampon : ces blocs doivent être APPLIQUÉS au
// volume avant la restauration, sinon la mémoire décrit un disque que le volume ne porte pas.

const DISQUE = 16 * BLOC_DU_DELTA;
let compteur = 0;

function volume() {
  compteur += 1;
  return openMemoryVolume({
    name: `delta-${compteur}`,
    size: DISQUE,
    journal: new BlockJournal(),
    faults: createFaultPlan(),
    flushDelay: 0,
  });
}

const bloc = (valeur) => new Uint8Array(BLOC_DU_DELTA).fill(valeur);

test("un delta encodé se relit à l'identique", () => {
  const blocs = new Map([
    [2, bloc(2)],
    [9, bloc(9)],
  ]);
  const relu = decoderLeDelta(encoderLeDelta({ disqueOctets: DISQUE, blocs }), {
    disqueOctets: DISQUE,
  });
  assert.deepEqual(
    relu.blocs.map(({ index }) => index),
    [2, 9],
  );
  assert.equal(relu.blocs[1].octets[0], 9);
});

test("un delta d'un autre disque est refusé", () => {
  const delta = encoderLeDelta({ disqueOctets: DISQUE, blocs: new Map([[1, bloc(1)]]) });
  assert.throws(() => decoderLeDelta(delta, { disqueOctets: DISQUE * 2 }), /disque/);
});

test("un delta tronqué, prolongé ou à la marque fausse est refusé", () => {
  const delta = encoderLeDelta({ disqueOctets: DISQUE, blocs: new Map([[1, bloc(1)]]) });
  assert.throws(
    () => decoderLeDelta(delta.subarray(0, delta.byteLength - 1), { disqueOctets: DISQUE }),
    /longueur/,
  );
  const long = new Uint8Array(delta.byteLength + 1);
  long.set(delta);
  assert.throws(() => decoderLeDelta(long, { disqueOctets: DISQUE }), /longueur/);
  const marque = delta.slice();
  marque[0] ^= 1;
  assert.throws(() => decoderLeDelta(marque, { disqueOctets: DISQUE }), /marque/);
});

test("un bloc hors du disque ou des index non croissants sont refusés", () => {
  const hors = encoderLeDelta({ disqueOctets: DISQUE, blocs: new Map([[16, bloc(1)]]) });
  assert.throws(() => decoderLeDelta(hors, { disqueOctets: DISQUE }), /hors du disque/);
  const delta = encoderLeDelta({
    disqueOctets: DISQUE,
    blocs: new Map([
      [3, bloc(3)],
      [4, bloc(4)],
    ]),
  });
  // Le second index est réécrit à 3 : un doublon.
  const vue = new DataView(delta.buffer, delta.byteOffset);
  // En-tête de 28 octets, puis une entrée de 4 + 4096 octets : le second index est à 28 + 4100.
  vue.setUint32(28 + 4 + BLOC_DU_DELTA, 3, true);
  assert.throws(() => decoderLeDelta(delta, { disqueOctets: DISQUE }), /croissants/);
});

test("le delta appliqué écrit ses blocs dans le volume, puis le flushe", async () => {
  const backend = volume();
  const delta = decoderLeDelta(
    encoderLeDelta({
      disqueOctets: DISQUE,
      blocs: new Map([
        [0, bloc(7)],
        [1, bloc(8)],
        [5, bloc(5)],
      ]),
    }),
    { disqueOctets: DISQUE },
  );
  const rendu = await appliquerLeDelta(backend, delta);
  assert.equal(rendu.blocs, 3);
  assert.equal((await backend.read(0, 1))[0], 7);
  assert.equal((await backend.read(BLOC_DU_DELTA, 1))[0], 8);
  assert.equal((await backend.read(5 * BLOC_DU_DELTA, 1))[0], 5);
  assert.equal((await backend.read(2 * BLOC_DU_DELTA, 1))[0], 0);
  assert.ok(backend.journal.counts().flush >= 1, "le delta doit finir par une barrière");
});

test("le delta est flushé par paliers : aucune génération ne dépasse le palier", async () => {
  const backend = volume();
  const blocs = new Map(Array.from({ length: 10 }, (_, i) => [i, bloc(i)]));
  const delta = decoderLeDelta(encoderLeDelta({ disqueOctets: DISQUE, blocs }), {
    disqueOctets: DISQUE,
  });
  await appliquerLeDelta(backend, delta, { palierOctets: 4 * BLOC_DU_DELTA });
  assert.ok(backend.journal.counts().flush >= 3);
});

test("l'enregistreur de fabrication garde les blocs écrits et rend la marque distribuée", () => {
  const image = new Uint8Array(DISQUE);
  const enregistreur = creerEnregistreurDeDonnees(image);
  let acquitte = 0;
  enregistreur.set(BLOC_DU_DELTA + 10, new Uint8Array([1, 2, 3]), () => (acquitte += 1));
  enregistreur.flush(() => (acquitte += 1));
  enregistreur.get(BLOC_DU_DELTA + 10, 3, (lu) => assert.deepEqual([...lu], [1, 2, 3]));
  assert.equal(acquitte, 2);
  assert.deepEqual(enregistreur.get_state(), [MARQUE_DISTRIBUEE, DISQUE, BLOC_DU_DELTA]);
  const delta = decoderLeDelta(enregistreur.delta(), { disqueOctets: DISQUE });
  assert.deepEqual(
    delta.blocs.map(({ index }) => index),
    [1],
  );
  assert.equal(delta.blocs[0].octets[10], 1);
});
