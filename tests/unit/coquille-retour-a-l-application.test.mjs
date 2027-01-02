// Le RETOUR À L'APPLICATION (#610) : une demande vaut un démarrage, et un seul.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, mock, test } from "node:test";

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

mock.timers.enable({ apis: ["setTimeout"] });
afterEach(() => (documentElement.dataset.vue = "parcours"));

function banc({ issue = "ouvrir", ecran = "travailler" } = {}) {
  const b = { clics: 0, dits: [], etat: { ecran }, rapport: { dephasage: { issue } } };
  b.bouton = { disabled: false, hidden: false, click: () => (b.clics += 1) };
  b.menu = { open: true };
  b.fermer = () => {};
  b.noeuds = {
    "demarrer-application": b.bouton,
    "menu-du-coffre": b.menu,
    "annonce-du-geste-texte": { textContent: "" },
    "fermer-l-annonce": { addEventListener: (_type, reagir) => (b.fermer = reagir) },
  };
  b.retour = creerLeRetourALApplication({
    noeud: (id) => b.noeuds[id],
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

test("sans le cadre, rien ne démarre (#640) ; une réponse tardive laisse partir la demande", () => {
  const b = banc();
  b.retour.demander({ texte: "Ouvert." });
  for (const courtier of ["attendu", "injoignable"]) {
    b.rapport = { dephasage: { issue: "ouvrir" }, courtier };
    b.retour.tenter();
    assert.equal(b.clics, 0, courtier);
  }
  b.rapport = { dephasage: { issue: "ouvrir" }, courtier: "present" };
  b.retour.tenter();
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

test("après une sauvegarde : l'application installée dans la séance, ou qui tournait, redémarre, menu fermé", () => {
  for (const [issue, tournait, clics] of [
    ["installer", false, 1],
    ["mettre-a-jour", true, 1],
    ["mettre-a-jour", false, 0],
  ]) {
    const b = banc({ issue });
    b.retour.demander({ texte: "Sauvée.", annonce: "Faite.", sauvegarde: true, tournait });
    assert.deepEqual(b.dits, [], "rien n'est dit avant le départ");
    b.retour.tenter();
    assert.equal(b.clics, clics, `${issue}, tournait : ${tournait}`);
    assert.equal(b.menu.open, clics === 0, "l'application se voit sans geste");
    assert.deepEqual(b.dits, clics === 1 ? ["Sauvée. Votre application redémarre."] : []);
    const annonce = b.noeuds["annonce-du-geste-texte"];
    assert.equal(annonce.textContent, "", "la région est rendue avant son texte");
    mock.timers.tick(100);
    assert.equal(annonce.textContent, clics === 1 ? "Faite." : "");
    b.fermer();
    assert.equal(annonce.textContent, "");
  }
});

test("un clic de la personne sur un bouton annule la demande ; un clic de la page, non", () => {
  for (const [evenement, clics] of [
    [{ isTrusted: true, target: { closest: () => ({}) } }, 0],
    [{ isTrusted: false, target: { closest: () => ({}) } }, 1],
    [{ isTrusted: true, target: { closest: () => null } }, 1],
  ]) {
    const b = banc();
    b.retour.demander({ texte: "Sauvée.", sauvegarde: true });
    cliquer(evenement);
    b.retour.tenter();
    assert.equal(b.clics, clics);
    assert.equal(/redémarre/.test(b.dits.join()), clics === 1, "annulée, rien n'est annoncé");
  }
});
