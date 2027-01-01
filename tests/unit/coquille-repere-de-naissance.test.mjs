/**
 * Le REPÈRE de naissance (#603, ADR 0069) : ce qui fait effacer, ou garder, le `sessionStorage` d'un onglet.
 * Le parcours réel est dans `tests/browser/coquille-stockage-applicatif.spec.mjs`.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  FICHIER_DU_REPERE,
  creerLeRepereDeNaissance,
} from "../../src/coquille/repere-de-naissance.mjs";

/** L'OPFS d'un navigateur, partagé par ses onglets ; `panne` est levée par l'opération qu'elle nomme. */
function navigateurFeint() {
  const fichiers = new Map();
  const monde = { fichiers, panne: {}, tirages: 0 };
  const jouer = (operation) => {
    if (monde.panne[operation]) throw new DOMException("panne", monde.panne[operation]);
  };
  monde.racine = async () => {
    jouer("racine");
    return {
      getFileHandle: async (nom, { create = false } = {}) => {
        if (!create && !fichiers.has(nom)) throw new DOMException("absent", "NotFoundError");
        return {
          getFile: async () => {
            jouer("lire");
            return { text: async () => fichiers.get(nom) };
          },
          createWritable: async () => {
            jouer("ecrire");
            let texte = "";
            return {
              write: async (morceau) => void (texte += morceau),
              close: async () => void fichiers.set(nom, texte),
            };
          },
        };
      },
    };
  };
  return monde;
}

/** Un onglet : son `sessionStorage` survit aux pages qu'il charge. */
function ongletFeint(monde, session = new Map()) {
  const stockage = {
    getItem: (cle) => session.get(cle) ?? null,
    setItem: (cle, valeur) => void session.set(cle, valeur),
  };
  return {
    session,
    /** Une page neuve, dans cet onglet. */
    charger: (lireLaSession = () => stockage) =>
      creerLeRepereDeNaissance({
        ouvrirLaRacine: monde.racine,
        session: lireLaSession,
        tirer: () => `tirage-${(monde.tirages += 1)}`,
      }),
  };
}

test("l'onglet où naît le coffre garde sa session, à chaque réouverture", async () => {
  const monde = navigateurFeint();
  const onglet = ongletFeint(monde);
  const page = onglet.charger();
  assert.equal(await page.naitre(), true);
  assert.equal(await page.sessionAVider(), false);
  assert.equal(await onglet.charger().sessionAVider(), false);
});

test("un coffre né AILLEURS fait effacer la session, une fois", async () => {
  const monde = navigateurFeint();
  const ancien = ongletFeint(monde);
  await ancien.charger().naitre();
  await ongletFeint(monde).charger().naitre();
  const page = ancien.charger();
  assert.equal(await page.sessionAVider(), true);
  // Tant que rien n'est effacé, rien n'est retenu.
  assert.equal(await ancien.charger().sessionAVider(), true);
  page.retenir();
  assert.equal(await ancien.charger().sessionAVider(), false);
});

test("un onglet DUPLIQUÉ emporte le repère avec la session : il est jugé comme l'original", async () => {
  const monde = navigateurFeint();
  const onglet = ongletFeint(monde);
  await onglet.charger().naitre();
  const double = ongletFeint(monde, new Map(onglet.session));
  assert.equal(await double.charger().sessionAVider(), false);
  await ongletFeint(monde).charger().naitre();
  assert.equal(await double.charger().sessionAVider(), true);
});

test("un coffre d'AVANT le repère en reçoit un, et chaque onglet est effacé une fois", async () => {
  const monde = navigateurFeint();
  const onglet = ongletFeint(monde);
  const page = onglet.charger();
  assert.equal(await page.sessionAVider(), true);
  assert.equal(monde.fichiers.get(FICHIER_DU_REPERE), "tirage-1");
  page.retenir();
  assert.equal(await onglet.charger().sessionAVider(), false);
  assert.equal(monde.tirages, 1);
});

test("un repère ILLISIBLE, ou qui ne s'écrit pas, fait effacer et ne remplace rien", async () => {
  for (const operation of ["racine", "lire"]) {
    const monde = navigateurFeint();
    const onglet = ongletFeint(monde);
    await onglet.charger().naitre();
    monde.panne = { [operation]: "UnknownError" };
    const page = onglet.charger();
    assert.equal(await page.sessionAVider(), true, operation);
    page.retenir();
    monde.panne = {};
    assert.equal(monde.fichiers.get(FICHIER_DU_REPERE), "tirage-1", operation);
  }
  const neuf = navigateurFeint();
  neuf.panne = { ecrire: "QuotaExceededError" };
  assert.equal(await ongletFeint(neuf).charger().sessionAVider(), true);
});

test("une session ILLISIBLE fait effacer, et son refus d'écrire n'interrompt rien", async () => {
  const monde = navigateurFeint();
  const interdite = () => {
    throw new DOMException("refusé", "SecurityError");
  };
  const page = ongletFeint(monde).charger(interdite);
  assert.equal(await page.naitre(), true);
  assert.equal(await page.sessionAVider(), true);
});

test("sans repère ÉCRIT, le coffre ne naît pas", async () => {
  const monde = navigateurFeint();
  monde.panne = { ecrire: "QuotaExceededError" };
  assert.equal(await ongletFeint(monde).charger().naitre(), false);
});
