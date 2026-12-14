import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import reserves from "../../src/vm/noms-reserves-parametres.mjs";
import {
  declarationParametresValide,
  preparerParametres,
} from "../../src/vm/parametres-applicatifs.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON_EXTERNE", mode: "fourni", libelle: "Jeton du service" },
];

test("les réserves ESM sont strictement identiques au JSON du guest", () => {
  const json = new URL("../../src/vm/noms-reserves-parametres.json", import.meta.url);
  assert.deepStrictEqual(reserves, JSON.parse(readFileSync(json, "utf8")));
});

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

test("les déclarations hôte refusent les noms réservés", () => {
  for (const nom of [
    "PATH",
    "SECRET_KEY_BASE",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "DATABASE_URL",
    "APP_DATABASE_URL",
    "RACK_ENV",
    "LOG_LEVEL",
    "TZ",
    "WEB_CONCURRENCY",
    "LANG",
  ]) {
    assert.equal(declarationParametresValide([{ nom, mode: "genere" }]), false, nom);
  }
});

test("une valeur hôte accepte 4 096 octets UTF-8 et refuse un octet de plus", () => {
  const declaration = declarations.find(({ mode }) => mode === "fourni");
  const valeur = "é".repeat(2048);
  const saisies = { [declaration.nom]: valeur };
  const trop = { [declaration.nom]: valeur + "x" };
  assert.deepEqual(preparerParametres([declaration], {}, saisies).valeurs, saisies);
  assert.deepEqual(preparerParametres([], saisies, {}).valeurs, saisies);
  assert.throws(() => preparerParametres([declaration], {}, trop), /Saisie invalide/);
  assert.throws(() => preparerParametres([], trop, {}), /Valeurs conservées invalides/);
});

test("le plan hôte accepte 128 valeurs conservées et en refuse 129", () => {
  const existants = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`CLE_${i}`, "x"]));
  assert.deepEqual(preparerParametres([], existants, {}).valeurs, existants);
  assert.throws(
    () => preparerParametres([], { ...existants, AUTRE: "x" }, {}),
    /Valeurs conservées invalides/,
  );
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
