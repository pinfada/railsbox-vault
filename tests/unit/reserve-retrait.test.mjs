/**
 * Le GESTE « Retirer la copie hors connexion » (#299, ADR 0048 § 11) : borné à l'inscription et aux
 * caches de la COQUILLE.
 *
 * Gardes éprouvées : 29 (geste qui vide tout ; geste qui désinscrit toute inscription de l'origine), et celles
 * de #561 : jamais un Service Worker inscrit sans son cache.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { appliquerLeGesteDeRetrait, retirerLaCopie } from "../../src/coquille/reserve-retrait.mjs";
import { FauxConteneur, FauxSW, FausseInscription, attendre } from "./support-reserve-page.mjs";

const DELAI_MS = 40;
const cachesDe = (noms, journal = []) => {
  const presents = new Set(noms);
  return {
    supprimes: [],
    keys: async () => [...presents],
    delete: async function (nom) {
      journal.push("vider");
      this.supprimes.push(nom);
      return presents.delete(nom);
    },
  };
};

/** Le Service Worker de la coquille, qui dit combien de fenêtres il voit (`undefined` : muet). */
const swDeLaCoquille = (fenetres = () => 1) =>
  new FauxSW({
    scriptURL: "https://coquille.test/sw-coquille.mjs",
    reponses: {
      clients: () => {
        const nombre = fenetres();
        return nombre === undefined ? undefined : { fenetres: nombre };
      },
    },
  });
const coquille = (surcharges = {}) =>
  new FausseInscription({
    active: swDeLaCoquille(),
    scope: "https://coquille.test/",
    ...surcharges,
  });
/** Le geste, avec des délais courts. */
const retirer = (o) => retirerLaCopie({ delaiMs: DELAI_MS, ...o });
/** Borne une attente : un geste qui ne rend jamais la main rougit sur une ASSERTION, pas sur le délai de la suite. */
const borne = (promesse) =>
  Promise.race([promesse, attendre(DELAI_MS * 20).then(() => "le geste ne rend pas la main")]);
/** Un conteneur comme WebKit dans un onglet touché (#558) : `getRegistration("/")` ne rend rien, `ready` si. */
function conteneurAveugle(inscription) {
  const conteneur = new FauxConteneur({ inscription });
  conteneur.getRegistration = async () => undefined;
  return conteneur;
}
const autre = new FausseInscription({
  active: new FauxSW({ scriptURL: "https://coquille.test/autre/sw.js" }),
  scope: "https://coquille.test/autre/",
});

test("le geste désinscrit l'inscription de la COQUILLE et supprime les caches `reserve-*` — rien d'autre", async () => {
  const inscription = coquille();
  const conteneur = new FauxConteneur({ inscription, registrations: [inscription, autre] });
  const caches = cachesDe(["reserve-abc", "reserve-def", "autre-cache", "reserve"]);
  const issue = await retirer({ conteneur, caches });
  assert.equal(inscription.desinscrite, true);
  assert.equal(autre.desinscrite, false, "une inscription distincte survit");
  assert.deepEqual(caches.supprimes.sort(), ["reserve-abc", "reserve-def"]);
  assert.deepEqual(
    await caches.keys(),
    ["autre-cache", "reserve"],
    "un cache d'un autre nom survit",
  );
  assert.equal(issue.desinscrite, true);
});

test('jamais `getRegistrations()` puis tout désinscrire : l\'inscription est retrouvée par `getRegistration("/")`, VÉRIFIÉE sur son script, puis seule désinscrite', async () => {
  const conteneur = new FauxConteneur({
    inscription: coquille(),
    registrations: [coquille(), autre],
  });
  conteneur.getRegistrations = async () => {
    throw new Error("getRegistrations ne doit pas être appelé");
  };
  await retirer({ conteneur, caches: cachesDe([]) });
});

test("une inscription à la racine dont le script N'EST PAS celui de la coquille n'est pas désinscrite", async () => {
  const etrangere = new FausseInscription({
    active: new FauxSW({ scriptURL: "https://coquille.test/un-autre-sw.js" }),
    scope: "https://coquille.test/",
  });
  const caches = cachesDe(["reserve-abc"]);
  const issue = await retirer({
    conteneur: new FauxConteneur({ inscription: etrangere }),
    caches,
  });
  assert.equal(etrangere.desinscrite, false);
  assert.equal(issue.desinscrite, false);
  assert.equal(issue.motif, "impossible");
  assert.deepEqual(caches.supprimes, [], "rien n'a été désinscrit : rien n'est vidé (#561)");
});

test("le script est reconnu sur l'un des trois Workers : actif, en attente, installant ; une autre portée n'est pas la racine", async () => {
  for (const emplacement of ["active", "waiting", "installing"]) {
    const sw = new FauxSW({ scriptURL: "https://coquille.test/sw-coquille.mjs" });
    const inscription = new FausseInscription({ [emplacement]: sw });
    await retirer({ conteneur: new FauxConteneur({ inscription }), caches: cachesDe([]) });
    assert.equal(inscription.desinscrite, true, emplacement);
  }
  const sousPortee = new FausseInscription({
    active: new FauxSW({ scriptURL: "https://coquille.test/sw-coquille.mjs" }),
    scope: "https://coquille.test/sous/",
  });
  await retirer({
    conteneur: new FauxConteneur({ inscription: sousPortee }),
    caches: cachesDe([]),
  });
  assert.equal(sousPortee.desinscrite, false, "la portée n'est pas la racine de l'origine");
});

test("aucune inscription trouvée : rien n'est vidé, et le geste le dit sans erreur, même sans API", async () => {
  for (const conteneur of [new FauxConteneur({ inscription: null }), undefined]) {
    const caches = cachesDe(["reserve-x"]);
    const issue = await retirer({ conteneur, caches });
    assert.deepEqual(issue, { desinscrite: false, caches: [], motif: "impossible" });
    assert.deepEqual(caches.supprimes, []);
  }
});

test("WebKit répond « rien » à `getRegistration` : l'inscription est retrouvée par `ready`, vérifiée, désinscrite (#558, #561)", async () => {
  const inscription = coquille();
  const caches = cachesDe(["reserve-x"]);
  const issue = await retirer({ conteneur: conteneurAveugle(inscription), caches });
  assert.equal(inscription.desinscrite, true);
  assert.deepEqual(issue, { desinscrite: true, caches: ["reserve-x"], motif: null });
  // Une recherche qui rejette ne ferme pas l'autre chemin.
  const rejetee = coquille();
  const conteneur = conteneurAveugle(rejetee);
  conteneur.getRegistration = async () => {
    throw new TypeError("refus du moteur");
  };
  assert.equal((await retirer({ conteneur, caches: cachesDe([]) })).desinscrite, true);
});

test("PLUSIEURS INSCRIPTIONS : `ready` rend celle d'une autre portée ou d'un autre script, elle survit et rien n'est vidé", async () => {
  const autreScript = new FausseInscription({
    active: new FauxSW({ scriptURL: "https://coquille.test/un-autre-sw.js" }),
  });
  for (const etrangere of [autre, autreScript]) {
    const caches = cachesDe(["reserve-x"]);
    const issue = await retirer({ conteneur: conteneurAveugle(etrangere), caches });
    assert.equal(etrangere.desinscrite, false);
    assert.equal(issue.motif, "impossible");
    assert.deepEqual(caches.supprimes, []);
  }
});

test("`ready` et `getRegistration` qui ne répondent jamais sont BORNÉS : le geste rend la main", async () => {
  const conteneur = new FauxConteneur({ inscription: null });
  conteneur.getRegistration = () => new Promise(() => {});
  Object.defineProperty(conteneur, "ready", { get: () => new Promise(() => {}) });
  const issue = await borne(retirer({ conteneur, caches: cachesDe(["reserve-x"]) }));
  assert.deepEqual(issue, { desinscrite: false, caches: [], motif: "impossible" });
});

test("la désinscription vient AVANT le vidage (#561)", async () => {
  const journal = [];
  const inscription = coquille();
  inscription.unregister = async () => {
    await attendre(5);
    journal.push("désinscrire");
    return true;
  };
  await retirer({
    conteneur: new FauxConteneur({ inscription }),
    caches: cachesDe(["reserve-a", "reserve-b"], journal),
  });
  assert.deepEqual(journal, ["désinscrire", "vider", "vider"]);
});

test("`unregister()` qui rend `false`, qui rejette ou qui ne répond pas : rien n'est vidé (#561)", async () => {
  for (const unregister of [
    async () => false,
    async () => {
      throw new Error("refus du moteur");
    },
    () => new Promise(() => {}),
  ]) {
    const inscription = coquille();
    inscription.unregister = unregister;
    const caches = cachesDe(["reserve-x"]);
    const issue = await borne(retirer({ conteneur: new FauxConteneur({ inscription }), caches }));
    assert.deepEqual(issue, { desinscrite: false, caches: [], motif: "impossible" });
    assert.deepEqual(caches.supprimes, []);
  }
});

test("une AUTRE FENÊTRE ouverte : ni désinscription ni vidage, et le motif est nommé (#561)", async () => {
  const inscription = coquille({ active: swDeLaCoquille(() => 2) });
  const caches = cachesDe(["reserve-x"]);
  const issue = await retirer({ conteneur: new FauxConteneur({ inscription }), caches });
  assert.deepEqual(issue, { desinscrite: false, caches: [], motif: "autres-fenetres" });
  assert.equal(inscription.desinscrite, false);
  assert.deepEqual(caches.supprimes, []);
});

test("une fenêtre ouverte PENDANT la désinscription, ou un Service Worker muet : désinscrit, mais rien n'est vidé (#561)", async () => {
  const comptes = [1, 2];
  for (const fenetres of [() => comptes.shift(), () => undefined]) {
    const inscription = coquille({ active: swDeLaCoquille(fenetres) });
    const caches = cachesDe(["reserve-x"]);
    const issue = await retirer({ conteneur: new FauxConteneur({ inscription }), caches });
    assert.deepEqual(issue, { desinscrite: true, caches: [], motif: null });
    assert.deepEqual(caches.supprimes, []);
  }
});

test("un vidage COUPÉ après la désinscription n'annule pas le retrait : un cache orphelin n'est jamais servi (#561)", async () => {
  const caches = cachesDe(["reserve-a", "reserve-b"]);
  const supprimer = caches.delete;
  caches.delete = async function (nom) {
    if (nom === "reserve-a") throw new Error("coupure");
    return supprimer.call(this, nom);
  };
  const issue = await retirer({
    conteneur: new FauxConteneur({ inscription: coquille() }),
    caches,
  });
  assert.deepEqual(issue, { desinscrite: true, caches: ["reserve-b"], motif: null });
  const illisibles = { keys: () => Promise.reject(new Error("coupure")), delete: async () => true };
  const autreIssue = await retirer({
    conteneur: new FauxConteneur({ inscription: coquille() }),
    caches: illisibles,
  });
  assert.equal(autreIssue.desinscrite, true);
});

test("LE BOUTON recharge la page quand la copie est partie, et seulement alors ; sinon il dit pourquoi (#561)", async () => {
  const jouer = async (inscription) => {
    const vu = [];
    const partie = await appliquerLeGesteDeRetrait({
      conteneur: new FauxConteneur({ inscription }),
      caches: cachesDe(["reserve-x"]),
      delaiMs: DELAI_MS,
      recharger: () => vu.push("recharger"),
      dire: (motif) => vu.push(motif),
    });
    return [partie, ...vu];
  };
  assert.deepEqual(await jouer(coquille()), [true, "recharger"]);
  assert.deepEqual(await jouer(null), [false, "impossible"]);
  assert.deepEqual(await jouer(coquille({ active: swDeLaCoquille(() => 3) })), [
    false,
    "autres-fenetres",
  ]);
});
