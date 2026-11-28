// Le SIGNE DE VIE du guest : il travaille, même muet (#351, ADR 0055).
//
// Sous Chrome, le chargement de Rails d'upkeep reste MUET plusieurs minutes : Puma n'écrit rien entre
// son `PID` et son `Listening`. Une fenêtre de silence fondée sur les lignes déclarerait l'échec
// pendant un chargement légitime. Le signe de vie est donc aussi ce que l'hôte MESURE : instructions
// exécutées par le guest (`get_instruction_counter` de v86) et entrées-sorties du disque de données.
//
// Mesuré le 28/11/2026 sur upkeep : 80 à 170 M d'instructions par seconde pendant le chargement de
// Rails, sous Node comme sous Chromium ; 0,6 à 1 M par seconde guest au repos.

import assert from "node:assert/strict";
import test from "node:test";

import { SEUIL_D_ACTIVITE_PAR_SECONDE, creerSuiviDActivite } from "../../src/vm/signe-de-vie.mjs";

/** Un guest simulé : un compteur d'instructions 32 bits, un compteur d'E/S, une horloge. */
function guest() {
  const etat = { instant: 0, instructions: 0, entreesSorties: 0 };
  return {
    etat,
    avancer(ms, instructionsParSeconde, entreesSorties = 0) {
      etat.instant += ms;
      etat.instructions = (etat.instructions + (instructionsParSeconde * ms) / 1000) >>> 0;
      etat.entreesSorties += entreesSorties;
    },
    suivi() {
      return creerSuiviDActivite({
        lireInstructions: () => etat.instructions,
        lireEntreesSorties: () => etat.entreesSorties,
        maintenant: () => etat.instant,
      });
    },
  };
}

test("un guest MUET qui CALCULE est vivant : ses instructions avancent", () => {
  const g = guest();
  const suivi = g.suivi();
  for (let seconde = 0; seconde < 300; seconde += 2) {
    g.avancer(2_000, 115_000_000);
    assert.equal(suivi.derniereActivite(), g.etat.instant, `à ${g.etat.instant} ms`);
  }
});

test("un guest AU REPOS n'est pas vivant : son activité s'arrête au dernier calcul", () => {
  const g = guest();
  const suivi = g.suivi();
  g.avancer(2_000, 115_000_000);
  suivi.derniereActivite();
  for (let seconde = 0; seconde < 200; seconde += 2) g.avancer(2_000, 700_000);
  assert.equal(suivi.derniereActivite(), 2_000);
});

test("le compteur 32 bits qui REBOUCLE ne fait ni vivre ni mourir à tort", () => {
  const g = guest();
  g.etat.instructions = 0xffff_0000;
  const suivi = g.suivi();
  g.avancer(2_000, 200_000_000);
  assert.ok(g.etat.instructions < 0xffff_0000, "le compteur a rebouclé");
  assert.equal(suivi.derniereActivite(), 2_000);
});

test("une entrée-sortie du disque de données est un signe de vie, même sans calcul", () => {
  const g = guest();
  const suivi = g.suivi();
  g.avancer(5_000, 500_000, 3);
  assert.equal(suivi.derniereActivite(), 5_000);
});

test("une LIGNE du guest est un signe de vie, sauf l'écho de la sonde", () => {
  const g = guest();
  const suivi = g.suivi();
  g.avancer(3_000, 0);
  suivi.ligne("@VLT1 REQ r9 eyJ…");
  assert.equal(suivi.derniereActivite(), 0);
  suivi.ligne("* Booting Rails");
  assert.equal(suivi.derniereActivite(), 3_000);
});

test("le seuil sépare le repos du travail mesurés, avec une marge d'un ordre de grandeur", () => {
  assert.ok(SEUIL_D_ACTIVITE_PAR_SECONDE >= 5_000_000, "au-dessus du repos (≤ 1 M/s)");
  assert.ok(SEUIL_D_ACTIVITE_PAR_SECONDE <= 20_000_000, "sous le travail (≥ 80 M/s)");
});
