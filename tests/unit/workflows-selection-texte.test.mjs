import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const lire = (nom) =>
  readFile(new URL(`../../.github/workflows/${nom}.yml`, import.meta.url), "utf8");

test("aucun changement de libellé de PR ne déclenche un workflow", async () => {
  for (const nom of ["ci", "reprise"]) {
    const declencheurs = (await lire(nom)).split(/^permissions:/mu)[0];
    assert.doesNotMatch(declencheurs, /\b(?:labeled|unlabeled)\b/u, nom);
  }
});

test("la reprise peut encore être lancée manuellement et lit tous les libellés de la PR", async () => {
  const reprise = await lire("reprise");
  assert.match(reprise, /^ {2}workflow_dispatch:/mu);
  assert.match(reprise, /github\.event\.pull_request\.labels\.\*\.name/u);
});

test("les deux récapitulatifs CI reçoivent le verdict du plan sans filtre de chemins", async () => {
  const ci = await lire("ci");
  assert.doesNotMatch(ci, /^\s+paths(?:-ignore)?:/mu);
  assert.match(ci, /^ {2}plan:\n/mu);
  for (const nom of ["Qualité et tests", "Campagnes de mutation"]) {
    assert.match(ci, new RegExp(`^ {4}name: ${nom}\n {4}needs: \\[plan,`, "mu"));
  }
});
