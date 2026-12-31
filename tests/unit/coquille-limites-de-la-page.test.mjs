/**
 * La PAGE applique le verdict de `limitesAffichees` (#337). La règle est prouvée ailleurs
 * (`coquille-limites-affichage.test.mjs`) ; ici, le parcours tourne sous Node, avec un document
 * factice, et l'on lit ce qu'il écrit sur `#limites`.
 *
 * Le document factice ne prouve RIEN de la mise en page : ce que la personne voit reste à
 * `tests/apparence/parcours-etapes.spec.mjs`.
 */

import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { projeter } from "../../src/coquille/projection-de-la-revocation.mjs";
import { etatDeLaPhase } from "./support-revocation.mjs";

register("./support-resolution-web.mjs", import.meta.url);
const { creerParcoursDeLaPage } = await import("../../public/coquille/parcours-de-la-page.mjs");

globalThis.MutationObserver = class {
  observe() {}
};
globalThis.requestAnimationFrame = (rappel) => setImmediate(rappel);

/** Un nœud qui accepte tout ce que le parcours lui écrit, et ne contient rien. */
function creerNoeud() {
  const noeud = {
    // `null` : personne n'a encore écrit. Une ligne retirée de la page ne passe donc pour aucun verdict.
    hidden: null,
    textContent: "",
    value: "",
    dataset: {},
    style: {},
    children: [],
    addEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    toggleAttribute() {},
    getAttribute: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    contains: () => false,
    append() {},
    prepend() {},
    before() {},
    replaceWith() {},
    replaceChildren() {},
    focus() {},
  };
  return noeud;
}

function creerDocument() {
  const noeuds = new Map();
  const doc = {
    ...creerNoeud(),
    documentElement: creerNoeud(),
    body: creerNoeud(),
    getElementById(id) {
      if (!noeuds.has(id)) noeuds.set(id, creerNoeud());
      return noeuds.get(id);
    },
    createElement: creerNoeud,
    createComment: creerNoeud,
  };
  return doc;
}

/** Monte le parcours sur un coffre FERMÉ, et attend l'écran qui suit la lecture de la progression. */
async function monter(jeu) {
  const etat = etatDeLaPhase("FC", { jeu });
  const doc = creerDocument();
  await new Promise((progressionLue) => {
    creerParcoursDeLaPage({
      document: doc,
      location: new URL("https://coffre.example/"),
      history: { replaceState() {} },
      navigateur: { userAgent: "" },
      revocation: {
        etat: () => etat,
        projection: () => projeter(etat),
        lireLeConstat: () => null,
        abonner() {},
        appliquer() {},
        definirLIndice() {},
      },
      surLaProgression: progressionLue,
    });
  });
  return doc;
}

const titre = (doc) => doc.getElementById("parcours-titre").textContent;

test("à la création, la page MONTRE les limites de la version", async () => {
  const doc = await monter({ phrase: false, codes: 0 });
  assert.equal(titre(doc), "Créer votre coffre");
  assert.equal(doc.getElementById("limites").hidden, false);
});

test("à la réouverture, la page MASQUE les limites de la version", async () => {
  const doc = await monter({ phrase: true, codes: 0 });
  assert.equal(titre(doc), "Rouvrir votre coffre");
  assert.equal(doc.getElementById("limites").hidden, true);
});
