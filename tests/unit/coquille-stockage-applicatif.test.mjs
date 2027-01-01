/**
 * QUAND vider l'adresse applicative, et pour QUELLE application (#603, ADR 0068). Le parcours entier est
 * joué par `tests/browser/coquille-stockage-applicatif.spec.mjs` ; ici, chaque décision, une par une.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { identiteDeLApplication } from "../../src/coquille/identite-de-l-application.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import {
  CLE_DU_REPERE,
  conduiteDuStockage,
  creerLaPreparationDuStockage,
  enMarquantLesCoffresNeufs,
  repereDuStockage,
} from "../../src/coquille/stockage-applicatif.mjs";

function stockageFeint(depart) {
  const valeurs = new Map(depart === undefined ? [] : [[CLE_DU_REPERE, depart]]);
  return {
    getItem: (cle) => valeurs.get(cle) ?? null,
    setItem: (cle, valeur) => valeurs.set(cle, valeur),
    valeur: () => valeurs.get(CLE_DU_REPERE) ?? null,
  };
}

/** Une préparation dont chaque geste est noté, avec l'état du repère au moment où il a lieu. */
function preparation({ depart, application, rendu = { vide: true } }) {
  const stockage = stockageFeint(depart);
  const journal = [];
  const preparer = creerLaPreparationDuStockage({
    demanderLApplication: async () => application,
    repere: repereDuStockage(stockage),
    vider: async () => {
      journal.push(`vider:${stockage.valeur()}`);
      return rendu;
    },
    encadrer: () => journal.push(`encadrer:${stockage.valeur()}`),
    noter: (conduite) => journal.push(`noter:${conduite}`),
  });
  return { preparer, journal, stockage };
}

const A = { identite: "app:a", installee: true };

test("la MÊME application : rien n'est vidé, le cadre est créé", async () => {
  const p = preparation({ depart: "application:app:a", application: A });
  assert.equal(await p.preparer(), "app:a");
  assert.deepEqual(p.journal, ["noter:garder", "encadrer:application:app:a"]);
});

test("une AUTRE application : le repère dit « à vider » avant d'effacer, et le cadre vient après", async () => {
  const p = preparation({ depart: "application:app:b", application: A });
  await p.preparer();
  assert.deepEqual(p.journal, ["vider:a-vider", "noter:vider", "encadrer:application:app:a"]);
});

test("sans repère : un coffre déjà servi garde tout, un coffre sans application installée vide", () => {
  const repere = { absent: true, identite: null };
  assert.equal(conduiteDuStockage({ repere, identite: "app:a", installee: true }), "adopter");
  assert.equal(conduiteDuStockage({ repere, identite: "app:a", installee: false }), "vider");
});

test("un repère « à vider », ou illisible, vide toujours, application installée ou non", () => {
  for (const brut of ["a-vider", "n'importe quoi", "application"]) {
    const repere = repereDuStockage(stockageFeint(brut)).lire();
    assert.deepEqual(repere, { absent: false, identite: null }, brut);
    for (const installee of [true, false]) {
      assert.equal(conduiteDuStockage({ repere, identite: "app:a", installee }), "vider", brut);
    }
  }
});

test("le vidage ÉCHOUE : code nommé, aucun cadre, et le repère reste « à vider »", async () => {
  for (const rendu of [{ vide: false }, { vide: "oui" }, null]) {
    const p = preparation({ depart: "application:app:b", application: A, rendu });
    await assert.rejects(p.preparer(), { code: CODES_REFUS_COQUILLE.stockageApplicatifNonVide });
    assert.deepEqual(p.journal, ["vider:a-vider"]);
    assert.equal(p.stockage.valeur(), "a-vider");
  }
});

test("aucune application désignée : ni vidage, ni cadre, ni repère ; le Worker dira son motif", async () => {
  for (const application of [undefined, { identite: null, installee: true }]) {
    const p = preparation({ application });
    assert.equal(await p.preparer(), null);
    assert.deepEqual(p.journal, []);
    assert.equal(p.stockage.valeur(), null);
  }
});

test("un coffre CRÉÉ ou RESTAURÉ exige un vidage ; les autres demandes n'y touchent pas", async () => {
  const jouer = async (type, rendu) => {
    const stockage = stockageFeint("application:app:a");
    const demander = enMarquantLesCoffresNeufs({
      demander: async () => rendu,
      repere: repereDuStockage(stockage),
    });
    assert.equal(await demander(type, {}), rendu);
    return stockage.valeur();
  };
  assert.equal(await jouer("deverrouillage", { coffreCree: true }), "a-vider");
  assert.equal(await jouer("restaurer", {}), "a-vider");
  assert.equal(await jouer("deverrouillage", { coffreCree: false }), "application:app:a");
  assert.equal(await jouer("fermeture", undefined), "application:app:a");
});

test("une restauration REFUSÉE laisse le repère : le coffre en place n'a pas changé", async () => {
  const stockage = stockageFeint("application:app:a");
  const refus = new Error("fichier étranger");
  const demander = enMarquantLesCoffresNeufs({
    demander: async () => {
      throw refus;
    },
    repere: repereDuStockage(stockage),
  });
  await assert.rejects(demander("restaurer", {}), refus);
  assert.equal(stockage.valeur(), "application:app:a");
});

test("un coffre ÉPINGLÉ est identifié par son éditeur, jamais par l'`app.id` que l'auteur choisit", () => {
  const epinglage = { idDepot: "42", workflow: ".github/workflows/coffre.yml", etiquette: "v1" };
  const manifeste = { app: { id: "notes", version: "1.0.0" } };
  const epingle = identiteDeLApplication({ etat: { epinglage }, manifeste, servie: null });
  assert.deepEqual(epingle, {
    identite: "editeur:42:.github/workflows/coffre.yml",
    installee: true,
  });
  const autreVersion = identiteDeLApplication({
    etat: { epinglage: { ...epinglage, etiquette: "v2" } },
    manifeste: { app: { id: "notes", version: "2.0.0" } },
    servie: null,
  });
  assert.equal(autreVersion.identite, epingle.identite, "une mise à jour est la même application");
  const autreEditeur = identiteDeLApplication({
    etat: { epinglage: { ...epinglage, idDepot: "43" } },
    manifeste,
    servie: null,
  });
  assert.notEqual(autreEditeur.identite, epingle.identite);
});

test("sans épinglage : l'application installée passe avant celle que l'adresse sert", () => {
  const servie = { id: "servie" };
  assert.deepEqual(
    identiteDeLApplication({ etat: null, manifeste: { app: { id: "installee" } }, servie }),
    { identite: "app:installee", installee: true },
  );
  assert.deepEqual(identiteDeLApplication({ etat: null, manifeste: null, servie }), {
    identite: "app:servie",
    installee: false,
  });
  assert.deepEqual(identiteDeLApplication({ etat: null, manifeste: null, servie: null }), {
    identite: null,
    installee: false,
  });
});

test("un épinglage ILLISIBLE ne désigne personne : aucun repli sur `app.id`", () => {
  assert.deepEqual(
    identiteDeLApplication({
      etat: { refus: "VAULT_X" },
      manifeste: { app: { id: "notes" } },
      servie: { id: "notes" },
    }),
    { identite: null, installee: true },
  );
});
