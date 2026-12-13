/**
 * Les ÉTATS DE FRAÎCHEUR de la réserve (#299, ADR 0048 § 8) : une fonction pure, qui dit ce qui a été
 * OBSERVÉ, jamais plus. Priorité : le fait connu avant l'incertitude.
 *
 * Gardes éprouvées : 24 (une attente MUETTE n'est jamais « prête »), 25 (une version plus ancienne ou
 * différente n'est jamais « plus récente »), et l'effet de chaque état sur le portail.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  ETATS_DE_FRAICHEUR as E,
  causeDeLaRevocation,
  etatDeFraicheur,
} from "../../src/coquille/reserve-fraicheur.mjs";
import { CODES_REFUS_COQUILLE, messageDeRefus } from "../../src/coquille/refus-de-coquille.mjs";

const COURANTE = 5;
const base = { maj: "ok", attente: null, sequenceCourante: COURANTE };
const attente = (surcharges = {}) => ({
  sequence: 6,
  plancher: 0,
  retrait: false,
  muet: false,
  ...surcharges,
});

test("les sept états et le nominal existent, avec un identifiant et un texte qui dit ce qui a été observé", () => {
  assert.deepEqual(Object.keys(E).sort(), [
    "ATTENTE_MUETTE",
    "EN_COURS",
    "MISE_A_JOUR_PRETE",
    "NON_VERIFIABLE",
    "REVOCATION_CONNUE",
    "VERIFICATION_ECHOUEE",
    "VERIFIEE",
    "VERSION_DIFFERENTE",
  ]);
  const ids = new Set(Object.values(E).map((etat) => etat.id));
  assert.equal(ids.size, 8, "huit identifiants distincts");
  for (const etat of Object.values(E)) assert.ok(etat.texte.length > 20, etat.id);
});

test("1 · un Worker en attente IDENTIFIÉ au plancher supérieur : annonce non vérifiée, le portail AUTORISE (#347, ADR 0059 § 5)", () => {
  const etat = etatDeFraicheur({ ...base, attente: attente({ plancher: COURANTE + 1 }) });
  assert.equal(etat, E.REVOCATION_CONNUE);
  assert.equal(etat.effet, "autorise");
  assert.equal(causeDeLaRevocation(attente({ plancher: COURANTE + 1 }), COURANTE), "plancher");
  assert.match(etat.texte, /annonce que celle-ci est retirée/);
  assert.match(etat.texte, /n'est pas vérifiée/);
  assert.doesNotMatch(etat.texte, /le coffre ne s'ouvrira plus avec cette version/);
});

test("1 · un script de RETRAIT en attente : révocation connue, cause `retrait`", () => {
  const etat = etatDeFraicheur({ ...base, attente: attente({ retrait: true, sequence: 0 }) });
  assert.equal(etat, E.REVOCATION_CONNUE);
  assert.equal(causeDeLaRevocation(attente({ retrait: true, sequence: 0 }), COURANTE), "retrait");
});

test("la cause d'une révocation : `retrait`, `plancher`, ou rien — l'attente muette n'en est pas une", () => {
  assert.equal(causeDeLaRevocation(null, COURANTE), null);
  assert.equal(causeDeLaRevocation({ muet: true, plancher: 99, retrait: true }, COURANTE), null);
  assert.equal(causeDeLaRevocation(attente({ plancher: COURANTE }), COURANTE), null);
  assert.equal(causeDeLaRevocation(attente({ plancher: COURANTE + 1 }), COURANTE), "plancher");
  assert.equal(
    causeDeLaRevocation(attente({ retrait: true, plancher: 99 }), COURANTE),
    "retrait",
    "le retrait prime",
  );
});

test("un plancher ÉGAL à la séquence courante n'est pas une révocation (seul le supérieur l'est)", () => {
  assert.notEqual(
    etatDeFraicheur({ ...base, attente: attente({ plancher: COURANTE }) }),
    E.REVOCATION_CONNUE,
  );
});

test("2 · une attente MUETTE n'est PAS « prête » : non vérifiable, jamais « plus récente » (garde 24)", () => {
  const etat = etatDeFraicheur({ ...base, attente: { muet: true } });
  assert.equal(etat, E.ATTENTE_MUETTE);
  assert.equal(etat.effet, "autorise");
  assert.match(etat.texte, /n'a pas pu être identifiée/);
  assert.match(etat.texte, /Impossible de savoir si cette version a été retirée/);
  assert.doesNotMatch(etat.texte, /plus récente/);
});

test("3 · attente identifiée, séquence supérieure, plancher ≤ courante : mise à jour prête, non vérifiée", () => {
  const etat = etatDeFraicheur({ ...base, attente: attente({ sequence: 6, plancher: COURANTE }) });
  assert.equal(etat, E.MISE_A_JOUR_PRETE);
  assert.equal(etat.effet, "autorise");
  assert.match(
    etat.texte,
    /nouvelle version de la coquille est disponible, mais elle n'est pas vérifiée/,
  );
});

test("4 · une version EN ATTENTE de séquence égale ou inférieure n'est JAMAIS « plus récente » (garde 25)", () => {
  for (const sequence of [COURANTE, COURANTE - 1, 1, 0]) {
    const etat = etatDeFraicheur({ ...base, attente: attente({ sequence }) });
    assert.equal(etat, E.VERSION_DIFFERENTE, `séquence ${sequence}`);
    assert.equal(etat.effet, "autorise");
    assert.doesNotMatch(
      etat.texte.replace("n'est pas plus récente", ""),
      /plus récente/,
      `séquence ${sequence}`,
    );
    assert.match(etat.texte, /[Àà] vérifier auprès de l'éditeur/);
  }
});

test("5 · une version différente apparue dont l'installation a été REJETÉE : vérification échouée", () => {
  assert.equal(etatDeFraicheur({ ...base, maj: "rejetee" }), E.VERIFICATION_ECHOUEE);
});

test("6 · `update()` rejetée (réseau, 4xx, 5xx), délai dépassé ou non tentée : version courante non vérifiable, jamais « à jour »", () => {
  for (const maj of ["echec", "delai", "non-tentee"]) {
    const etat = etatDeFraicheur({ ...base, maj });
    assert.equal(etat, E.NON_VERIFIABLE, maj);
    assert.equal(etat.effet, "autorise");
    assert.doesNotMatch(etat.texte, /à jour|vérifiée/);
  }
});

test("7 · une vérification non réglée : en cours, le portail attend (borné)", () => {
  assert.equal(etatDeFraicheur({ ...base, maj: "en-cours" }), E.EN_COURS);
  assert.equal(E.EN_COURS.effet, "attend");
});

test("nominal · `update()` résolue, rien de nouveau, rien de rejeté : version vérifiée (preuve non signée)", () => {
  const etat = etatDeFraicheur(base);
  assert.equal(etat, E.VERIFIEE);
  assert.match(etat.texte, /preuve non signée/);
});

test("PRIORITÉ : le fait connu avant l'incertitude — une révocation l'emporte sur un échec de mise à jour, l'attente muette sur la vérification échouée", () => {
  assert.equal(
    etatDeFraicheur({
      maj: "echec",
      attente: attente({ plancher: 9 }),
      sequenceCourante: COURANTE,
    }),
    E.REVOCATION_CONNUE,
  );
  assert.equal(
    etatDeFraicheur({ maj: "rejetee", attente: { muet: true }, sequenceCourante: COURANTE }),
    E.ATTENTE_MUETTE,
  );
  assert.equal(
    etatDeFraicheur({
      maj: "echec",
      attente: attente({ sequence: 6 }),
      sequenceCourante: COURANTE,
    }),
    E.MISE_A_JOUR_PRETE,
  );
  assert.equal(
    etatDeFraicheur({ maj: "en-cours", attente: null, sequenceCourante: COURANTE }),
    E.EN_COURS,
  );
});

test("aucun état venu du Worker en attente ne refuse : tous autorisent ou attendent (#347, ADR 0059 § 5)", () => {
  const refus = Object.values(E).filter((etat) => etat.effet === "refuse");
  assert.deepEqual(refus, []);
});

// --- #347 : les états qui viennent du Service Worker EN ATTENTE ---------------------------------------
//
// Séquence, plancher et retrait sont ceux que le Worker en attente DÉCLARE. Ce Worker est servi par
// l'hébergeur, et rien ne l'authentifie (ADR 0048, `SECURITY.md`). Le bandeau ne doit donc ni pousser à
// l'adopter (« Fermez toutes les fenêtres… »), ni l'attribuer à l'éditeur. Il dit qu'il existe, qu'il
// n'est pas vérifié, et quand il s'appliquera.

const VIENNENT_DE_L_ATTENTE = [
  ["REVOCATION_CONNUE", () => etatDeFraicheur({ ...base, attente: attente({ plancher: 9 }) })],
  [
    "REVOCATION_CONNUE (retrait)",
    () => etatDeFraicheur({ ...base, attente: attente({ retrait: true, sequence: 0 }) }),
  ],
  ["ATTENTE_MUETTE", () => etatDeFraicheur({ ...base, attente: { muet: true } })],
  ["MISE_A_JOUR_PRETE", () => etatDeFraicheur({ ...base, attente: attente({ sequence: 6 }) })],
  ["VERSION_DIFFERENTE", () => etatDeFraicheur({ ...base, attente: attente({ sequence: 4 }) })],
];

test("#347 · un état qui vient du Worker en attente n'invite pas à l'adopter, et dit qu'il n'est pas vérifié", () => {
  for (const [nom, observer] of VIENNENT_DE_L_ATTENTE) {
    const { texte } = observer();
    assert.doesNotMatch(texte, /fermez|rouvrez-le|prête à s'ouvrir/i, `${nom} : invitation`);
    assert.doesNotMatch(texte, /l'éditeur annonce|par son éditeur/i, `${nom} : attribution`);
    assert.match(texte, /n'est pas vérifiée/, `${nom} : « non vérifiée »`);
    assert.match(
      texte,
      /s'appliquera à la prochaine ouverture du coffre, une fois toutes ses fenêtres fermées/,
      `${nom} : quand elle s'appliquera`,
    );
  }
});

test("#347 · « mise à jour prête » dit qu'une nouvelle version est disponible, sans la dire sûre", () => {
  const { texte } = etatDeFraicheur({ ...base, attente: attente({ sequence: 6 }) });
  assert.match(texte, /Une nouvelle version de la coquille est disponible/);
  assert.match(texte, /rien ne prouve qu'elle vient de l'éditeur/);
});

test("#347 · le refus « périmée » n'invite pas à adopter la version en attente, et dit l'annonce non vérifiée", () => {
  const texte = messageDeRefus(CODES_REFUS_COQUILLE.reservePerimee);
  assert.doesNotMatch(texte, /fermez|rouvrez-le|se remplace|par son éditeur/i);
  assert.match(texte, /annoncée comme retirée/);
  assert.match(texte, /n'est pas vérifiée/);
});
