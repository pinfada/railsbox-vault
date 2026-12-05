import assert from "node:assert/strict";
import test from "node:test";

import { creerLaBarreDuCoffre } from "../../public/coquille/barre-du-coffre.mjs";

function creerNoeud(id, { hidden = false } = {}) {
  const attributs = new Map();
  if (hidden) attributs.set("hidden", "");
  const noeud = {
    id,
    parentElement: null,
    children: [],
    tabIndex: 0,
    textContent: "",
    append(enfant) {
      if (enfant.parentElement) {
        const index = enfant.parentElement.children.indexOf(enfant);
        if (index !== -1) enfant.parentElement.children.splice(index, 1);
      }
      enfant.parentElement = noeud;
      noeud.children.push(enfant);
    },
    before(autre) {
      const parent = noeud.parentElement;
      if (!parent) return;
      autre.parentElement = parent;
      const index = parent.children.indexOf(noeud);
      parent.children.splice(index, 0, autre);
    },
    replaceWith(autre) {
      const parent = noeud.parentElement;
      if (!parent) return;
      if (autre.parentElement) {
        const ancienIndex = autre.parentElement.children.indexOf(autre);
        if (ancienIndex !== -1) autre.parentElement.children.splice(ancienIndex, 1);
      }
      const index = parent.children.indexOf(noeud);
      parent.children.splice(index, 1, autre);
      autre.parentElement = parent;
      noeud.parentElement = null;
    },
    closest(selecteur) {
      if (selecteur !== "[hidden]") return null;
      let courant = noeud;
      while (courant) {
        if (courant.hasAttribute("hidden")) return courant;
        courant = courant.parentElement;
      }
      return null;
    },
    hasAttribute(nom) {
      return attributs.has(nom);
    },
    getAttribute(nom) {
      return attributs.get(nom) ?? null;
    },
    setAttribute(nom, valeur) {
      attributs.set(nom, String(valeur));
    },
    toggleAttribute(nom, force) {
      if (force) attributs.set(nom, "");
      else attributs.delete(nom);
    },
  };
  return noeud;
}

function creerDocument({ continuerCache = false, largeurMatchMedia = true } = {}) {
  const noeuds = new Map();
  const enregistrer = (noeud) => {
    noeuds.set(noeud.id, noeud);
    return noeud;
  };

  const blocSauvegarde = enregistrer(creerNoeud("bloc-sauvegarde"));
  const blocVerrouiller = enregistrer(creerNoeud("bloc-verrouiller"));
  const blocContinuer = enregistrer(creerNoeud("bloc-continuer", { hidden: continuerCache }));
  const espaceDeTravail = enregistrer(creerNoeud("espace-de-travail"));

  const sauvegarder = enregistrer(creerNoeud("sauvegarder-le-coffre"));
  const verrouiller = enregistrer(creerNoeud("verrouiller-le-coffre"));
  const continuer = enregistrer(creerNoeud("parcours-continuer"));
  const cadre = enregistrer(creerNoeud("cadre-applicatif"));
  const panneau = enregistrer(creerNoeud("gestes-du-panneau"));
  const evitement = enregistrer(creerNoeud("lien-d-evitement"));

  blocSauvegarde.append(sauvegarder);
  blocVerrouiller.append(verrouiller);
  blocContinuer.append(continuer);
  espaceDeTravail.append(cadre);

  const doc = {
    defaultView: {
      matchMedia: () => ({
        matches: largeurMatchMedia,
        addEventListener() {},
      }),
    },
    createComment(texte) {
      return creerNoeud(`comment:${texte}`);
    },
  };

  return {
    doc,
    noeud: (id) => noeuds.get(id) ?? null,
    blocs: { blocSauvegarde, blocVerrouiller, blocContinuer, espaceDeTravail },
    gestes: { sauvegarder, verrouiller, continuer },
    cadre,
    panneau,
    evitement,
  };
}

test("#370 : application démarrée, tous les gestes sont réunis dans #gestes-du-panneau même sur grand écran, sans #gestes-de-la-barre ni déplacement du cadre", () => {
  const env = creerDocument({ largeurMatchMedia: true });
  const placerLesGestes = creerLaBarreDuCoffre({ doc: env.doc, noeud: env.noeud });

  placerLesGestes(true);

  assert.deepEqual(
    env.panneau.children.map((enfant) => enfant.id),
    ["sauvegarder-le-coffre", "verrouiller-le-coffre", "parcours-continuer"],
  );
  assert.equal(env.cadre.parentElement, env.blocs.espaceDeTravail);
  assert.equal(env.cadre.tabIndex, -1);
  assert.equal(env.evitement.getAttribute("href"), "#cadre-applicatif");
  assert.equal(env.evitement.textContent, "Aller à l'application");
  assert.equal(env.gestes.continuer.hasAttribute("data-hors-etape"), false);

  placerLesGestes(false);

  assert.deepEqual(env.panneau.children, []);
  assert.equal(env.gestes.sauvegarder.parentElement, env.blocs.blocSauvegarde);
  assert.equal(env.gestes.verrouiller.parentElement, env.blocs.blocVerrouiller);
  assert.equal(env.gestes.continuer.parentElement, env.blocs.blocContinuer);
  assert.equal(env.evitement.getAttribute("href"), "#parcours-titre");
  assert.equal(env.evitement.textContent, "Aller au parcours");
});

test("#370 : « Continuer » porte data-hors-etape dans le panneau lorsque son bloc d'origine est caché", () => {
  const env = creerDocument({ continuerCache: true, largeurMatchMedia: true });
  const placerLesGestes = creerLaBarreDuCoffre({ doc: env.doc, noeud: env.noeud });

  placerLesGestes(true);

  assert.equal(env.gestes.continuer.parentElement, env.panneau);
  assert.equal(env.gestes.continuer.hasAttribute("data-hors-etape"), true);

  placerLesGestes(false);

  assert.equal(env.gestes.continuer.parentElement, env.blocs.blocContinuer);
  assert.equal(env.gestes.continuer.hasAttribute("data-hors-etape"), false);
});
