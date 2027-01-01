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
    removeItem: (cle) => valeurs.delete(cle),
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
    retirerLeCadre: () => journal.push("retirer"),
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
  assert.deepEqual(p.journal, [
    "retirer",
    "vider:a-vider",
    "noter:vider",
    "encadrer:application:app:a",
  ]);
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
    assert.deepEqual(p.journal, ["retirer", "vider:a-vider"]);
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
  assert.equal(await jouer("deverrouiller", { coffreCree: true }), "a-vider");
  assert.equal(await jouer("restaurer", {}), "a-vider");
  assert.equal(await jouer("deverrouiller", { coffreCree: false }), "application:app:a");
  assert.equal(await jouer("fermeture", undefined), "application:app:a");
});

/** Une demande dont la réponse ne vient JAMAIS : l'onglet est fermé pendant que le Worker écrit. */
function demandeSansReponse({ depart, type, absent = true }) {
  const stockage = stockageFeint(depart);
  const vus = [];
  const demander = enMarquantLesCoffresNeufs({
    demander: () => {
      vus.push(repereDuStockage(stockage).lire());
      return new Promise(() => {});
    },
    repere: repereDuStockage(stockage),
    coffreAbsent: () => absent,
  });
  void demander(type, {});
  return { stockage, vus };
}

test("onglet fermé AVANT la réponse : restauré ou créé, le coffre fera vider, repère absent ou identique", () => {
  for (const type of ["restaurer", "deverrouiller"]) {
    for (const depart of [undefined, "application:app:a"]) {
      const { stockage, vus } = demandeSansReponse({ depart, type });
      const attendu = { absent: false, identite: null };
      assert.deepEqual(vus, [attendu], `${type} : posé avant que le Worker ne reçoive la demande`);
      const repere = repereDuStockage(stockage).lire();
      const conduite = conduiteDuStockage({ repere, identite: "app:a", installee: true });
      assert.equal(conduite, "vider", `${type}, ${depart}`);
    }
  }
});

test("rouvrir un coffre qui EXISTE ne touche pas au repère, même si la réponse ne vient pas", () => {
  const depart = "application:app:a";
  const { stockage } = demandeSansReponse({ depart, type: "deverrouiller", absent: false });
  assert.equal(stockage.valeur(), depart);
});

/** Une restauration refusée sous `code`, pendant laquelle `pendant` peut agir sur le même stockage. */
async function restaurationRefusee({ depart, code, pendant = () => {} }) {
  const stockage = stockageFeint(depart);
  const demander = enMarquantLesCoffresNeufs({
    demander: async () => {
      pendant(stockage);
      throw Object.assign(new Error("refus"), { code });
    },
    repere: repereDuStockage(stockage),
  });
  await assert.rejects(demander("restaurer", {}), { code });
  return stockage.valeur();
}

test("restauration refusée parce qu'un coffre EST LÀ : son repère est rendu, il ne perdra rien", async () => {
  // « Enveloppe manquante » : les fichiers d'un coffre sont là, et la restauration n'a rien écrit (#585).
  for (const code of [
    CODES_REFUS_COQUILLE.emplacementOccupe,
    CODES_REFUS_COQUILLE.enveloppeManquante,
  ]) {
    for (const depart of [undefined, "application:app:a", "a-vider"]) {
      assert.equal(await restaurationRefusee({ depart, code }), depart ?? null);
    }
  }
});

test("restauration rompue en COURS d'écriture : le vidage reste exigé", async () => {
  for (const code of ["VAULT_ARCHIVE_DIGEST_MISMATCH", undefined]) {
    const brut = await restaurationRefusee({ depart: "application:app:a", code });
    assert.equal(repereDuStockage(stockageFeint(brut)).lire().identite, null);
  }
});

test("un AUTRE onglet a exigé un vidage entre-temps : un refus ici ne l'efface pas", async () => {
  const brut = await restaurationRefusee({
    depart: "application:app:a",
    code: CODES_REFUS_COQUILLE.emplacementOccupe,
    pendant: (stockage) => repereDuStockage(stockage).exigerLeVidage(),
  });
  assert.equal(brut, "a-vider");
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
