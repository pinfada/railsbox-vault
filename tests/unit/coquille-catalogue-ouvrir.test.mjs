/**
 * Le catalogue d'applications sur l'origine du coffre : `#ouvrir=<id>` (#368).
 *
 * Preuve unitaire de :
 *  1. la fonction pure qui lit `location.hash` et rend l'adresse du descripteur ;
 *  2. la liaison stricte entre `#ouvrir=<id>` et `prefixeDesArtefacts === "/artifacts/<id>/"` ;
 *  3. le refus « application étrangère » d'un coffre A ouvert par `#ouvrir=B`, avec la conduite
 *     indiquant comment ouvrir A sans rien installer, migrer ni toucher.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  ADRESSE_DESCRIPTEUR,
  adresseDuDescripteur,
  estIdentifiantDuCatalogue,
  formeDuDescripteur,
  identifiantDuCatalogue,
  lireLeDescripteur,
  prefixeDuCatalogue,
} from "../../src/coquille/descripteur-applicatif.mjs";
import { conduiteApplicationEtrangere } from "../../src/coquille/cause-du-demarrage.mjs";
import {
  constaterPourLaPage,
  lireEtPreparer,
} from "../../src/coquille/preparation-du-demarrage.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

function reponseJson(corps, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    type: "basic",
    json: async () => corps,
  };
}

function descripteurDe(id, { prefixe = `/artifacts/${id}/`, version = "1.0.0" } = {}) {
  const base = descripteurDEpreuve();
  return {
    ...base,
    application: { ...base.application, id, version },
    prefixeDesArtefacts: prefixe,
  };
}

// --- 1. Parseur pur de `location.hash` ------------------------------------------------------------

test("sans fragment ou avec un autre fragment, l'adresse est `/artifacts/application.json` inchangée", () => {
  for (const hash of [
    "",
    "#",
    undefined,
    null,
    42,
    "#section",
    "#etape=3",
    "#fermer=mon-app",
    "#ouvrir",
    "#OUVRIR=mon-app",
    "#foo=1&ouvrir=mon-app",
  ]) {
    assert.equal(adresseDuDescripteur(hash), ADRESSE_DESCRIPTEUR, `hash=${String(hash)}`);
    assert.equal(identifiantDuCatalogue(hash), null, `id pour hash=${String(hash)}`);
    assert.equal(prefixeDuCatalogue(hash), null, `préfixe pour hash=${String(hash)}`);
  }
});

test("`#ouvrir=<id>` valide choisit `/artifacts/<id>/application.json` et son préfixe `/artifacts/<id>/`", () => {
  const max64 = `a${"b".repeat(63)}`;
  for (const id of ["a", "0", "mon-app", "App_1.2-rc1", "app.v2", max64]) {
    assert.equal(estIdentifiantDuCatalogue(id), true, `id valide : ${id}`);
    assert.equal(identifiantDuCatalogue(`#ouvrir=${id}`), id);
    assert.equal(adresseDuDescripteur(`#ouvrir=${id}`), `/artifacts/${id}/application.json`);
    assert.equal(prefixeDuCatalogue(`#ouvrir=${id}`), `/artifacts/${id}/`);
  }
  assert.equal(adresseDuDescripteur("ouvrir=sans-diese"), "/artifacts/sans-diese/application.json");
});

test("un `<id>` hors règle, une URL complète, une autre origine ou `..` retombe sur le descripteur fixe", () => {
  const tropLong = `a${"b".repeat(64)}`;
  const invalides = [
    "",
    tropLong,
    ".app",
    "-app",
    "_app",
    "..",
    "a..b",
    "../autre",
    "a/../b",
    "a/b",
    "a\\b",
    "/artifacts/a",
    "https://evil.example/app",
    "http://127.0.0.1:4173/artifacts/a",
    "//evil.example/app",
    "a?b=1",
    "a&b=1",
    "a#b",
    "a%2Fb",
    "a%2e%2e",
    "a b",
    "a\nb",
  ];
  for (const id of invalides) {
    assert.equal(estIdentifiantDuCatalogue(id), false, `id refusé : ${JSON.stringify(id)}`);
    assert.equal(identifiantDuCatalogue(`#ouvrir=${id}`), null, `fragment refusé : ${id}`);
    assert.equal(
      adresseDuDescripteur(`#ouvrir=${id}`),
      ADRESSE_DESCRIPTEUR,
      `adresse par défaut pour ${id}`,
    );
    assert.equal(prefixeDuCatalogue(`#ouvrir=${id}`), null);
  }
});

// --- 2. Liaison stricte `prefixeDesArtefacts === /artifacts/<id>/` --------------------------------

test("`formeDuDescripteur` exige `prefixeDesArtefacts === /artifacts/<id>/` quand un préfixe est attendu", () => {
  const bon = descripteurDe("mon-app");
  assert.deepEqual(formeDuDescripteur(bon, { prefixeAttendu: "/artifacts/mon-app/" }), {
    valide: true,
    motif: null,
  });

  const autrePrefixe = descripteurDe("mon-app", { prefixe: "/artifacts/reference-image/" });
  const refuse = formeDuDescripteur(autrePrefixe, { prefixeAttendu: "/artifacts/mon-app/" });
  assert.equal(refuse.valide, false);
  assert.match(refuse.motif, /catalogue|préfixe/i);

  const prefixeElargi = descripteurDe("mon-app", { prefixe: "/artifacts/mon-app-2/" });
  assert.equal(
    formeDuDescripteur(prefixeElargi, { prefixeAttendu: "/artifacts/mon-app/" }).valide,
    false,
  );
});

test("`lireLeDescripteur` avec `#ouvrir=<id>` charge `/artifacts/<id>/application.json` et lie son préfixe", async () => {
  const appels = [];
  const descripteur = descripteurDe("app-a");
  const recuperer = async (adresse, options) => {
    appels.push({ adresse, options });
    return reponseJson(descripteur);
  };

  const lu = await lireLeDescripteur({ recuperer, fragment: "#ouvrir=app-a" });
  assert.equal(lu.present, true);
  assert.equal(lu.descripteur.application.id, "app-a");
  assert.equal(appels.length, 1);
  assert.equal(appels[0].adresse, "/artifacts/app-a/application.json");
  assert.equal(appels[0].options.redirect, "manual");
});

test("`lireLeDescripteur` avec `#ouvrir=<id>` refuse un descripteur dont le préfixe pointe ailleurs", async () => {
  const trompeur = descripteurDe("app-a", { prefixe: "/artifacts/app-b/" });
  const lu = await lireLeDescripteur({
    recuperer: async () => reponseJson(trompeur),
    fragment: "#ouvrir=app-a",
  });
  assert.equal(lu.present, false);
  assert.match(lu.motif, /catalogue|préfixe/i);
});

test("`lireLeDescripteur` hors connexion avec `#ouvrir=B` refuse un descripteur scellé dont le préfixe est A", async () => {
  const luRefuse = await lireLeDescripteur({
    recuperer: async () => {
      throw new TypeError("Failed to fetch");
    },
    repliHorsConnexion: async () => ({
      present: true,
      descripteur: descripteurDe("app-a"),
      horsConnexion: { rangeLe: 1, manifesteV86: {} },
    }),
    fragment: "#ouvrir=app-b",
  });
  assert.equal(luRefuse.present, false);
  assert.match(luRefuse.motif, /catalogue|préfixe/i);

  const luAccepte = await lireLeDescripteur({
    recuperer: async () => {
      throw new TypeError("Failed to fetch");
    },
    repliHorsConnexion: async () => ({
      present: true,
      descripteur: descripteurDe("app-b"),
      horsConnexion: { rangeLe: 1, manifesteV86: {} },
    }),
    fragment: "#ouvrir=app-b",
  });
  assert.equal(luAccepte.present, true);
  assert.equal(luAccepte.descripteur.application.id, "app-b");
});

// --- 3. Coffre contenant A ouvert par `#ouvrir=B` -------------------------------------------------

test("coffre contenant A ouvert par `#ouvrir=B` : refus `applicationEtrangere` sans rien toucher", async () => {
  const manifesteA = {
    app: { id: "app-a", version: "1.0.0", schema: "20260101000001" },
  };
  const demandes = [];
  const recuperer = async (adresse) => {
    demandes.push(adresse);
    if (adresse === "/artifacts/app-b/application.json") return reponseJson(descripteurDe("app-b"));
    return reponseJson({}, 404);
  };

  const constat = await constaterPourLaPage({
    nom: "application",
    recuperer,
    lireManifeste: async () => manifesteA,
    fragment: "#ouvrir=app-b",
  });
  assert.deepEqual(demandes, ["/artifacts/app-b/application.json"]);
  assert.equal(constat.issue, "refus");
  assert.equal(constat.code, C.applicationEtrangere);
  assert.equal(constat.coffre.id, "app-a");
  assert.equal(constat.servie.id, "app-b");

  const depart = await lireEtPreparer({
    cleDeVolume: async () => new Uint8Array(32),
    nom: "application",
    miseAJour: false,
    delaiMs: 1_000,
    fragment: "#ouvrir=app-b",
    lire: ({ fragment }) => lireLeDescripteur({ recuperer, fragment }),
    lireManifeste: async () => manifesteA,
  });
  assert.equal(depart.rendu.demarree, false);
  assert.equal(depart.rendu.code, C.applicationEtrangere);
  assert.equal(depart.rendu.dephasage.coffre.id, "app-a");
  assert.equal(depart.rendu.dephasage.servie.id, "app-b");
});

test("`conduiteApplicationEtrangere` indique comment ouvrir l'application A du coffre", () => {
  const texte = conduiteApplicationEtrangere("app-a");
  assert.match(texte, /une autre application/i);
  assert.match(texte, /sauvegarde/i);
  assert.match(texte, /#ouvrir=app-a/);

  // Un identifiant absent ou hors règle n'est jamais recopié dans un `#ouvrir=`.
  for (const invalide of [null, undefined, "", "../evil", "https://evil.example"]) {
    const neutre = conduiteApplicationEtrangere(invalide);
    assert.match(neutre, /une autre application/i);
    assert.doesNotMatch(neutre, /#ouvrir=/);
  }
});
