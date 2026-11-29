import { test } from "node:test";
import assert from "node:assert/strict";
import {
  comparerSchemasMultiples,
  validerSchemasMultiples,
} from "../../src/vm/schemas-multiples.mjs";

test("détecte une migration secondaire même si le schéma principal ne change pas", () => {
  assert.deepEqual(
    comparerSchemasMultiples(
      { primary: "20260101000000", cache: "1" },
      { primary: "20260101000000", cache: "2" },
    ),
    { issue: "migration", modifiees: ["cache"] },
  );
});

test("refuse un retour arrière ou la disparition d'une base même si une autre avance", () => {
  const volume = { primary: "9", cache: "10" };
  assert.deepEqual(comparerSchemasMultiples(volume, { primary: "11", cache: "9" }), {
    issue: "anterieur",
    base: "cache",
  });
  assert.deepEqual(comparerSchemasMultiples(volume, { primary: "11" }), {
    issue: "anterieur",
    base: "cache",
  });
});

test("ajout, identité et reprise d'une intention sont explicites", () => {
  assert.deepEqual(comparerSchemasMultiples({ primary: "0" }, { primary: "0", queue: "0" }), {
    issue: "migration",
    modifiees: ["queue"],
  });
  assert.deepEqual(comparerSchemasMultiples({ primary: "0" }, { primary: "0" }), {
    issue: "identique",
    modifiees: [],
  });
  assert.deepEqual(
    comparerSchemasMultiples(
      { primary: "1", cache: "1" },
      { primary: "2", cache: "1" },
      { primary: "2", cache: "2" },
    ),
    { issue: "anterieur", base: "cache" },
  );
  assert.deepEqual(comparerSchemasMultiples({ primary: "1" }, { primary: "2" }, { primary: "2" }), {
    issue: "migration",
    modifiees: ["primary"],
  });
});

test("refuse les vecteurs mal formés", () => {
  for (const vecteur of [
    null,
    [],
    {},
    { cache: "0" },
    { primary: "01" },
    { primary: 1 },
    { primary: "100000000000000" },
    { primary: "0", "../cache": "0" },
  ]) {
    assert.equal(validerSchemasMultiples(vecteur), false);
    assert.deepEqual(comparerSchemasMultiples(vecteur, { primary: "0" }), { issue: "invalide" });
  }
});
