// La liste EXACTE des moyens retirés et conservé dans la confirmation de révocation (#318, ADR 0062).
//
// Ce que ces épreuves tiennent :
//  - `detailDeRevocation` nomme exactement le moyen conservé et chaque autre moyen présent (phrase,
//    passkey, compte exact des feuilles de récupération, types inconnus), sans jamais exposer
//    d'identifiant d'emplacement ni d'octet ;
//  - cohérence EXACTE entre la liste annoncée avant acquit (`detailDeRevocation`) et le bilan réel
//    après acquit (`bilanDeRevocation`) sur toute combinaison d'emplacements ;
//  - `construireLaVue` rend `#revocation-confirmation-liste` (« Sera conservé » / « Sera retiré »)
//    uniquement dans la phase `C`, à partir de la seule projection de l'état.

import assert from "node:assert/strict";
import { test } from "node:test";

import { construireLaVue } from "../../src/coquille/construction-de-la-vue.mjs";
import { detailDeRevocation } from "../../src/coquille/moyens-nommes.mjs";
import { creerEtat, etatInitial } from "../../src/coquille/phases-de-la-revocation.mjs";
import { bilanDeRevocation } from "../../src/coquille/portabilite-du-coffre.mjs";
import { projeter } from "../../src/coquille/projection-de-la-revocation.mjs";
import { detailDeRevocation as detailReexporte } from "../../src/coquille/textes-de-la-revocation.mjs";
import { vueDe } from "../../src/coquille/vue-de-la-revocation.mjs";
import { EMPLACEMENTS_MAX, TYPES_KEK } from "../../src/vm/enveloppe/identite-enveloppe.mjs";
import { documentFactice } from "./support-dom-factice.mjs";

function donnees({ moyens = ["phrase"], codes = 0, typesInconnus = [], types = [] } = {}) {
  return Object.freeze({
    lecture: 3,
    public: Object.freeze({
      present: true,
      moyens: Object.freeze([...moyens]),
      nombreDeCodes: codes,
      typesInconnus: Object.freeze([...typesInconnus]),
      parametres: Object.freeze(types.map((typeKek) => Object.freeze({ typeKek }))),
      refus: null,
      versionEnveloppe: 2,
    }),
    constat: Object.freeze({ feuilleEprouvee: true }),
  });
}

function etatEnConfirmation({
  moyen = "phrase",
  moyens = ["phrase"],
  codes = 0,
  typesInconnus = [],
  types = [],
} = {}) {
  return creerEtat({
    phase: "C",
    donnees: donnees({ moyens, codes, typesInconnus, types }),
    session: Object.freeze({ moyen }),
    lecture: null,
    indice: false,
    occurrence: 5,
    sequence: 7,
  });
}

test("toutes les combinaisons de moyens : phrase, passkey, N feuilles et types inconnus", () => {
  // Ouvert par phrase avec passkey + 2 feuilles + 1 type inconnu.
  const parPhrase = detailDeRevocation("phrase", ["phrase", "webauthn-prf", "recuperation"], {
    codes: 2,
    typesInconnus: [99],
  });
  assert.equal(parPhrase.conserve, "votre phrase secrète");
  assert.deepEqual(parPhrase.retires, [
    "votre passkey",
    "2 feuilles de récupération",
    "1 autre moyen non reconnu par cette version",
  ]);
  assert.equal(parPhrase.nombreRetires, 4);

  // Ouvert par passkey avec phrase + 1 feuille.
  const parPasskey = detailDeRevocation(
    "webauthn-prf",
    ["phrase", "webauthn-prf", "recuperation"],
    {
      codes: 1,
    },
  );
  assert.equal(parPasskey.conserve, "votre passkey");
  assert.deepEqual(parPasskey.retires, ["votre phrase secrète", "1 feuille de récupération"]);
  assert.equal(parPasskey.nombreRetires, 2);

  // Ouvert par une feuille avec phrase + 3 feuilles au total (donc 2 autres feuilles retirées).
  const parCode3 = detailDeRevocation("recuperation", ["phrase", "recuperation"], { codes: 3 });
  assert.equal(parCode3.conserve, "la feuille avec laquelle vous venez d'ouvrir");
  assert.deepEqual(parCode3.retires, ["votre phrase secrète", "2 autres feuilles de récupération"]);
  assert.equal(parCode3.nombreRetires, 3);

  // Ouvert par une feuille avec 2 feuilles au total (donc 1 autre feuille retirée, au singulier).
  const parCode2 = detailDeRevocation("recuperation", ["recuperation"], { codes: 2 });
  assert.deepEqual(parCode2.retires, ["1 autre feuille de récupération"]);
  assert.equal(parCode2.nombreRetires, 1);

  // Aucun autre moyen : liste vide, nombreRetires = 0.
  const seulPhrase = detailDeRevocation("phrase", ["phrase"], { codes: 0 });
  assert.deepEqual(seulPhrase.retires, []);
  assert.equal(seulPhrase.nombreRetires, 0);

  const seulCode = detailDeRevocation("recuperation", ["recuperation"], { codes: 1 });
  assert.deepEqual(seulCode.retires, []);
  assert.equal(seulCode.nombreRetires, 0);

  // Moyen de séance inconnu ou inventaire absent : repli sûr sans inventer de liste.
  const inconnu = detailDeRevocation(null, ["phrase"], { codes: 1 });
  assert.deepEqual(inconnu.retires, []);
  assert.equal(inconnu.nombreRetires, 0);
  assert.equal(detailDeRevocation("phrase", null).nombreRetires, 0);
  assert.equal(detailReexporte, detailDeRevocation);

  // Plusieurs types inconnus : accord au pluriel.
  const deuxInconnus = detailDeRevocation("phrase", ["phrase"], {
    codes: 0,
    typesInconnus: [77, 99],
  });
  assert.deepEqual(deuxInconnus.retires, ["2 autres moyens non reconnus par cette version"]);
  assert.equal(deuxInconnus.nombreRetires, 2);
  assert.equal(vueDe(etatInitial(false)).typesInconnus, null);
});

test("la confirmation compte une deuxième passkey et ne contredit pas les retraits", () => {
  const passkey = TYPES_KEK["webauthn-prf"];
  const etat = etatEnConfirmation({
    moyen: "webauthn-prf",
    moyens: ["webauthn-prf"],
    types: [passkey, passkey, 99],
    typesInconnus: [99],
  });
  const doc = documentFactice();
  doc.body.append(construireLaVue(doc, projeter(etat)));
  const confirmation = doc.body.querySelector("#revocation-confirmation");
  assert.doesNotMatch(confirmation.textContent, /rien ne sera retiré/);
  assert.deepEqual(
    [...confirmation.querySelector("#revocation-confirmation-retires").children].map(
      (li) => li.textContent,
    ),
    ["1 autre passkey", "1 autre moyen non reconnu par cette version"],
  );
});

function* inventairesPossibles() {
  for (const inconnus of [[], [99], [77, 99], [99, 99]]) {
    const places = EMPLACEMENTS_MAX - inconnus.length;
    for (let phrase = 0; phrase <= places; phrase += 1) {
      for (let passkeys = 0; passkeys <= places - phrase; passkeys += 1) {
        for (let codes = 0; codes <= places - phrase - passkeys; codes += 1) {
          yield { phrase, "webauthn-prf": passkeys, recuperation: codes, inconnus };
        }
      }
    }
  }
}

test("les comptes annoncés et le bilan concordent pour chaque combinaison de moyens et d'ouverture", () => {
  for (const { inconnus, ...comptesDesMoyens } of inventairesPossibles()) {
    const moyens = Object.keys(comptesDesMoyens).filter((nom) => comptesDesMoyens[nom] > 0);
    const avant = [
      ...moyens.flatMap((nom) => Array(comptesDesMoyens[nom]).fill(TYPES_KEK[nom])),
      ...inconnus,
    ].map((typeKek) => ({ typeKek }));

    for (const moyen of moyens) {
      const detail = detailDeRevocation(moyen, moyens, {
        codes: comptesDesMoyens.recuperation,
        typesInconnus: inconnus,
        comptesDesMoyens,
      });
      const bilan = bilanDeRevocation({
        avant: { emplacements: avant },
        apres: { version: 3, emplacements: [{ typeKek: TYPES_KEK[moyen] }] },
      });
      const cas = `${JSON.stringify({ comptesDesMoyens, inconnus })}, ouvert par ${moyen}`;
      assert.equal(detail.nombreRetires, bilan.nombreRetires, cas);
      assert.deepEqual(detail.comptesRetires, bilan.retires, cas);
    }
  }
});

test("`vueDe` expose `typesInconnus` et `construireLaVue` affiche la liste exacte dans `#revocation-confirmation`", () => {
  const etat = etatEnConfirmation({
    moyen: "phrase",
    moyens: ["phrase", "webauthn-prf", "recuperation"],
    codes: 2,
    typesInconnus: [99],
  });
  assert.deepEqual(vueDe(etat).typesInconnus, [99]);

  const doc = documentFactice();
  const hote = doc.createElement("div");
  doc.body.append(hote);
  hote.append(construireLaVue(doc, projeter(etat)));

  const conserve = hote.querySelector("#revocation-confirmation-conserve").textContent;
  assert.match(conserve, /Sera conservé : votre phrase secrète\./);

  const items = [...hote.querySelector("#revocation-confirmation-retires").children].map(
    (li) => li.textContent,
  );
  assert.deepEqual(items, [
    "votre passkey",
    "2 feuilles de récupération",
    "1 autre moyen non reconnu par cette version",
  ]);
  // Aucun identifiant hexadécimal d'emplacement n'est jamais exposé.
  assert.doesNotMatch(hote.querySelector("#revocation-confirmation").textContent, /[0-9a-f]{16,}/i);

  // Cas 0 autre moyen : aucune liste `<ul>`, mention explicite « aucun autre moyen ».
  const etatSeul = etatEnConfirmation({ moyen: "phrase", moyens: ["phrase"], codes: 0 });
  const hoteSeul = doc.createElement("div");
  doc.body.append(hoteSeul);
  hoteSeul.append(construireLaVue(doc, projeter(etatSeul)));
  assert.equal(hoteSeul.querySelector("#revocation-confirmation-retires"), null);
  assert.match(
    hoteSeul.querySelector("#revocation-confirmation-retires-titre").textContent,
    /Sera retiré : aucun autre moyen\./,
  );
});
