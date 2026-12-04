import assert from "node:assert/strict";
import test from "node:test";

import { preparerParametres } from "../../src/vm/parametres-applicatifs.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON_EXTERNE", mode: "fourni", libelle: "Jeton du service" },
];

test("les secrets générés sont stables et la saisie externe reste facultative", () => {
  const sequence = [];
  const tirer = () => {
    sequence.push(true);
    return "a".repeat(64);
  };
  const premier = preparerParametres(declarations, {}, {}, tirer);
  assert.deepEqual(premier, {
    valeurs: { CLE_LOCALE: "a".repeat(64) },
    demandes: [{ nom: "JETON_EXTERNE", libelle: "Jeton du service" }],
  });
  const suivant = preparerParametres(declarations, premier.valeurs, { JETON_EXTERNE: "" }, tirer);
  assert.deepEqual(suivant.valeurs, premier.valeurs);
  assert.equal(sequence.length, 1);
});

test("une mise à jour conserve les secrets existants et ajoute les nouveaux sans les régénérer", () => {
  const existants = { CLE_LOCALE: "ancienne", JETON_EXTERNE: "jeton" };
  const resultat = preparerParametres(declarations, existants, {}, () => {
    throw Error("tirage inattendu");
  });
  assert.deepEqual(resultat, { valeurs: existants, demandes: [] });
  assert.notEqual(resultat.valeurs, existants);
  const apres = preparerParametres([{ nom: "NOUVELLE_CLE", mode: "genere" }], existants, {}, () =>
    "b".repeat(64),
  );
  assert.deepEqual(apres.valeurs, { ...existants, NOUVELLE_CLE: "b".repeat(64) });
  assert.deepEqual(existants, { CLE_LOCALE: "ancienne", JETON_EXTERNE: "jeton" });
});

test("la déclaration ferme les noms réservés, doublons, modes inconnus et libellés techniques", () => {
  for (const valeur of [
    [{ nom: "PATH", mode: "genere" }],
    [
      { nom: "CLE", mode: "genere" },
      { nom: "CLE", mode: "genere" },
    ],
    [{ nom: "CLE", mode: "deviner" }],
    [{ nom: "TOKEN", mode: "fourni", libelle: "TOKEN" }],
  ])
    assert.throws(() => preparerParametres(valeur, {}, {}, () => "a".repeat(64)));
});

test("aucune saisie ne peut écraser un secret généré ou injecter une variable", () => {
  assert.throws(() =>
    preparerParametres(declarations, {}, { CLE_LOCALE: "attaque" }, () => "a".repeat(64)),
  );
  assert.throws(() =>
    preparerParametres(declarations, {}, { LD_PRELOAD: "attaque" }, () => "a".repeat(64)),
  );
});

test("la génération par défaut tire un secret distinct pour chaque coffre", () => {
  const declaration = [{ nom: "CLE_LOCALE", mode: "genere" }];
  const premier = preparerParametres(declaration, {}, {}).valeurs.CLE_LOCALE;
  const second = preparerParametres(declaration, {}, {}).valeurs.CLE_LOCALE;
  assert.match(premier, /^[0-9a-f]{64}$/);
  assert.notEqual(premier, second);
});
