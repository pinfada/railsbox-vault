// Le RETOUR À L'APPLICATION (#610) : une demande vaut un démarrage, et un seul.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";

const RACINE = new URL("../../", import.meta.url);
registerHooks({
  resolve: (specifier, contexte, suivant) =>
    suivant(
      specifier.startsWith("/src/") ? new URL(`.${specifier}`, RACINE).href : specifier,
      contexte,
    ),
});

/** Un clic de la personne, tel que le document le livre. */
let cliquer = () => {};
globalThis.MutationObserver = class {
  observe() {}
};
const documentElement = { dataset: { vue: "parcours" } };
globalThis.document = {
  documentElement,
  addEventListener: (_type, reagir) => (cliquer = reagir),
};
const { creerLeRetourALApplication } =
  await import("../../public/coquille/retour-a-l-application.mjs");

afterEach(() => (documentElement.dataset.vue = "parcours"));

function banc({ issue = "ouvrir", ecran = "travailler" } = {}) {
  const b = { clics: 0, dits: [], etat: { ecran }, rapport: { dephasage: { issue } } };
  b.bouton = { disabled: false, hidden: false, click: () => (b.clics += 1) };
  b.menu = { open: false };
  b.retour = creerLeRetourALApplication({
    noeud: (id) => (id === "demarrer-application" ? b.bouton : b.menu),
    etat: b.etat,
    lireJson: () => b.rapport,
    reussir: (texte) => b.dits.push(texte),
  });
  return b;
}

test("une demande vaut UN démarrage : un échec n'en relance aucun", () => {
  const b = banc();
  b.retour.tenter();
  assert.equal(b.clics, 0, "rien sans demande");
  b.retour.demander({ texte: "Ouvert." });
  b.retour.tenter();
  b.retour.tenter();
  assert.equal(b.clics, 1);
  assert.deepEqual(b.dits, ["Ouvert."], "la réussite du geste est redite après le clic");
  assert.equal(b.retour.prendreLAcquis(), "Ouvert.");
  assert.equal(b.retour.prendreLAcquis(), "", "une seule fois");
  assert.equal(b.menu.open, false);
});

test("la demande attend le constat du Worker, le bouton rouvert et l'écran de l'application", () => {
  const b = banc({ ecran: "chargement" });
  b.rapport = { dephasage: null };
  b.bouton.disabled = true;
  b.retour.demander({ texte: "" });
  b.retour.tenter();
  b.etat.ecran = "accueil";
  b.retour.tenter();
  b.rapport = { dephasage: { issue: "ouvrir" } };
  b.retour.tenter();
  assert.equal(b.clics, 0);
  b.bouton.disabled = false;
  b.retour.tenter();
  assert.equal(b.clics, 1);
});

test("rien ne part à la place d'un choix, sous un refus, sans application, ni en vue complète", () => {
  for (const issue of ["mettre-a-jour", "refus", "installer", null]) {
    const b = banc({ issue });
    b.retour.demander({ texte: "" });
    b.retour.tenter();
    b.rapport = { dephasage: { issue: "ouvrir" } };
    b.retour.tenter();
    assert.equal(b.clics, 0, `issue ${issue}`);
  }
  const cache = banc();
  cache.bouton.hidden = true;
  cache.retour.demander({ texte: "", tournait: true });
  cache.retour.tenter();
  assert.equal(cache.clics, 0, "« Démarrer » n'est pas offert");
  documentElement.dataset.vue = "complete";
  const complete = banc();
  complete.retour.demander({ texte: "" });
  complete.retour.tenter();
  assert.equal(complete.clics, 0, "vue complète");
});

test("après une sauvegarde : l'application installée dans la séance, ou qui tournait, redémarre, menu ouvert", () => {
  for (const [issue, tournait, clics] of [
    ["installer", false, 1],
    ["mettre-a-jour", true, 1],
    ["mettre-a-jour", false, 0],
  ]) {
    const b = banc({ issue });
    b.retour.demander({ texte: "Sauvée.", sauvegarde: true, tournait });
    b.retour.tenter();
    assert.equal(b.clics, clics, `${issue}, tournait : ${tournait}`);
    assert.equal(b.menu.open, clics === 1);
  }
});

test("un clic de la personne sur un bouton annule la demande ; un clic de la page, non", () => {
  for (const [evenement, clics] of [
    [{ isTrusted: true, target: { closest: () => ({}) } }, 0],
    [{ isTrusted: false, target: { closest: () => ({}) } }, 1],
    [{ isTrusted: true, target: { closest: () => null } }, 1],
  ]) {
    const b = banc();
    b.retour.demander({ texte: "" });
    cliquer(evenement);
    b.retour.tenter();
    assert.equal(b.clics, clics);
  }
});
