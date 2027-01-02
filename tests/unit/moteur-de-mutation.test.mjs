import assert from "node:assert/strict";
import { test } from "node:test";
import { campagneDeMutation } from "../../tools/moteur-de-mutation.mjs";

test("le diagnostic nomme l'épreuve rouge avant la mutation", () => {
  const fichier = "tests/unit/fixtures/mutation-epreuve-rouge.mjs";
  const { resultats } = campagneDeMutation({
    mutations: [
      {
        nom: "témoin",
        garde: "témoin",
        fichier,
        avant: 'assert.fail("échec initial délibéré")',
        apres: "assert.ok(true)",
        epreuves: [fichier],
      },
    ],
  });
  assert.equal(resultats[0].applicable, false);
  assert.equal(resultats[0].tue, false);
  assert.match(resultats[0].raison, /témoin nommé de l'échec initial/);
});

test("un filtre sans épreuve ne peut pas tuer un mutant", () => {
  const fichier = "tests/unit/fixtures/mutation-epreuve-rouge.mjs";
  const { resultats } = campagneDeMutation({
    mutations: [
      {
        nom: "filtre vide",
        garde: "filtre vide",
        fichier,
        avant: 'assert.fail("échec initial délibéré")',
        apres: "assert.ok(true)",
        epreuves: [fichier],
        filtre: "épreuve inexistante 661",
      },
    ],
  });
  assert.equal(resultats[0].tue, false);
  assert.match(resultats[0].raison, /aucune épreuve/i);
});
