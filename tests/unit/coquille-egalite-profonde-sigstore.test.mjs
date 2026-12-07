/**
 * Substitut de `util.isDeepStrictEqual` du bundle Sigstore vendu (#347, ADR 0059 § 9). `node:util`
 * sert d'ORACLE : chaque verdict est celui de Node sur les valeurs que `@sigstore/verify` compare
 * (horodatages `{ type, timestamp: Date }`), et le substitut échoue FERMÉ (inégal) ailleurs.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual as oracle } from "node:util";

import substitut, { isDeepStrictEqual } from "../../src/coquille/egalite-profonde-sigstore.mjs";

const CAS = [
  [1, 1],
  [1, 2],
  [NaN, NaN],
  [0, -0],
  ["a", "a"],
  ["a", "b"],
  [null, null],
  [null, undefined],
  [undefined, undefined],
  [{}, null],
  [null, {}],
  [{ a: 1 }, { a: 1 }],
  [{ a: 1 }, { a: 2 }],
  [{ a: 1 }, { b: 1 }],
  [{ a: 1 }, { a: 1, b: 2 }],
  [{ a: undefined }, { b: undefined }],
  [{ a: { b: [1, 2, { c: 3 }] } }, { a: { b: [1, 2, { c: 3 }] } }],
  [{ a: { b: [1, 2, { c: 3 }] } }, { a: { b: [1, 2, { c: 4 }] } }],
  [
    [1, 2],
    [1, 2],
  ],
  [
    [1, 2],
    [2, 1],
  ],
  [
    [1, 2],
    [1, 2, 3],
  ],
  [[], {}],
  [new Date(1e12), new Date(1e12)],
  [new Date(1e12), new Date(1e12 + 1)],
  [
    { type: "tlog", timestamp: new Date(5) },
    { type: "tlog", timestamp: new Date(5) },
  ],
  [
    { type: "tlog", timestamp: new Date(5) },
    { type: "tsa", timestamp: new Date(5) },
  ],
  [new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])],
  [new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])],
  [new Uint8Array([1, 2, 3]), new Uint8Array([1, 2])],
  [Buffer.from([1, 2]), new Uint8Array([1, 2])],
  [Object.create(null), {}],
];

test("le substitut rend le verdict de node:util sur les valeurs que la bibliothèque compare", () => {
  CAS.forEach(([a, b], i) => {
    assert.equal(isDeepStrictEqual(a, b), oracle(a, b), `cas ${i}`);
    assert.equal(isDeepStrictEqual(b, a), oracle(b, a), `cas ${i} (inverse)`);
  });
});

test("l'export par défaut porte la seule fonction que la bibliothèque appelle", () => {
  assert.deepEqual(Object.keys(substitut), ["isDeepStrictEqual"]);
  assert.equal(substitut.isDeepStrictEqual, isDeepStrictEqual);
});

test("deux dates invalides (NaN) sont égales : `node:util` diverge entre Node 22 (false) et Node 24 (true)", () => {
  // Hors de la table comparée à l'oracle, qui change de verdict d'une version de Node à l'autre.
  // Le substitut tranche comme Node 24 : deux horodatages illisibles identiques sont des doublons.
  assert.equal(isDeepStrictEqual(new Date(NaN), new Date(NaN)), true);
  assert.equal(isDeepStrictEqual(new Date(NaN), new Date(0)), false);
});
