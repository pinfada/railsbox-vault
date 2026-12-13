// REDONNER UNE PHRASE OU UNE PASSKEY APRÈS RÉVOCATION (#245, ADR 0020 et 0028).
//
// Couvre les quatre couches sans navigateur :
//  1. contrat de messages (`ajouterMoyen` / `ajouterMoyenReponse`, refus sur le port restreint) ;
//  2. gardes pures (`exigerRequeteDAjout`, `exigerMoyenAbsent`) et refus pendant un geste long ;
//  3. Worker de confiance réel (`public/runtime-worker-deverrouillage.mjs`) : ajout d'une phrase
//     et d'une passkey après révocation d'urgence, réouverture sous le nouveau moyen, refus sur
//     coffre verrouillé / doublon / enveloppe pleine / paramètres faibles / KEK extractible ;
//  4. contrôleur de page (`monterLAjoutDeMoyen`) : politique de phrase #225/#240, effacement du
//     champ avant dérivation, passage par `modifier` (C2-3), annonces et refus.

import assert from "node:assert/strict";
import test from "node:test";

import { evaluerRequete } from "../../src/coquille/admission-applicative.mjs";
import {
  exigerMoyenAbsent,
  exigerRequeteDAjout,
  monterLAjoutDeMoyen,
} from "../../src/coquille/ajout-de-moyen.mjs";
import {
  REPONSES_PRIVILEGIEES,
  TYPES_APPLICATIFS,
  TYPES_PRIVILEGIES,
  enveloppeDeMessage,
  enveloppePrivilegiee,
} from "../../src/coquille/contrat-de-messages.mjs";
import { BLOCS, ECRANS, GESTES_LONGS, MESSAGES } from "../../src/coquille/parcours.mjs";
import { CODE_PHRASE_FAIBLE } from "../../src/coquille/politique-de-phrase.mjs";
import { refusPendantUnGesteLong } from "../../src/coquille/portabilite-du-coffre.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { lirePublic } from "../../src/coquille/vue-de-la-revocation.mjs";
import {
  CALIBRATION_PHRASE,
  parametresDePhrase,
  tirerSelDePhrase,
} from "../../src/vm/derivation/derivateur-phrase.mjs";
import { DERIVATION_ERROR_CODES } from "../../src/vm/derivation/derivation-errors.mjs";
import {
  SEL_PRF_OCTETS,
  encoderParametresPublics,
} from "../../src/vm/derivation/parametres-publics.mjs";
import {
  ajouterEmplacement,
  inventorierEnveloppe,
  revoquerToutSauf,
} from "../../src/vm/enveloppe-de-cle.mjs";
import { ENVELOPPE_ERROR_CODES } from "../../src/vm/enveloppe/enveloppe-errors.mjs";
import { TYPES_KEK } from "../../src/vm/enveloppe/identite-enveloppe.mjs";
import { octetsEnHex } from "../../src/vm/format-chiffre/octets.mjs";
import { creerMoyenDeRecuperation } from "../../src/vm/moyen-de-recuperation.mjs";
import { documentFactice } from "./support-dom-factice.mjs";
import { etatDeLaPhase } from "./support-revocation.mjs";
import {
  ETATS_DU_VOLUME,
  IDENTIFIANT_DU_COFFRE,
  KEK,
  fermerLesBancs,
  kekDeLaPage,
  messageDeCode,
  messageDePhrase,
  supportDe,
  workerDeverrouillage,
} from "./support-worker-deverrouillage.mjs";

test.afterEach(fermerLesBancs);

const KEK_2 = Uint8Array.from({ length: 32 }, (_, i) => 0x51 + i);
const KEK_3 = Uint8Array.from({ length: 32 }, (_, i) => 0x81 + i);
const PHRASE_VALIDE = "cheval batterie agrafe correcte";

function parametresPhraseHex() {
  return octetsEnHex(parametresDePhrase({ sel: tirerSelDePhrase(), ...CALIBRATION_PHRASE }));
}

function parametresPrfHex() {
  return octetsEnHex(
    encoderParametresPublics(TYPES_KEK["webauthn-prf"], {
      rpId: "127.0.0.1",
      identifiantCredential: "aa".repeat(16),
      sel: "bb".repeat(SEL_PRF_OCTETS),
    }),
  );
}

async function kekExtractible() {
  return crypto.subtle.importKey("raw", KEK_2, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}

async function fermer(w) {
  const backend = w.interne.backend;
  w.interne.backend = null;
  w.interne.kek = null;
  w.interne.etat = ETATS_DU_VOLUME.verrouille;
  await backend?.close();
}

// --- 1. Contrat de messages et frontière ----------------------------------------------------------

test("[contrat] ajouterMoyen est privilégié, apparié et refusé sur le port restreint", async () => {
  assert.equal(typeof TYPES_PRIVILEGIES.ajouterMoyen, "string");
  assert.equal(typeof TYPES_PRIVILEGIES.ajouterMoyenReponse, "string");
  assert.equal(REPONSES_PRIVILEGIEES.has(TYPES_PRIVILEGIES.ajouterMoyenReponse), true);
  assert.equal(Object.values(TYPES_APPLICATIFS).includes(TYPES_PRIVILEGIES.ajouterMoyen), false);

  const verdict = evaluerRequete(
    enveloppeDeMessage(TYPES_PRIVILEGIES.ajouterMoyen, { correlation: "c-1" }),
  );
  assert.equal(verdict.admise, false);
  assert.equal(verdict.code, CODES_REFUS_COQUILLE.portPrivilegie);

  const kek = await kekDeLaPage(KEK_2);
  const message = enveloppePrivilegiee(TYPES_PRIVILEGIES.ajouterMoyen, {
    moyen: "phrase",
    kek,
    parametresHex: parametresPhraseHex(),
    identifiantEmplacement: "b2b2b2b2b2b2b2b2",
  });
  assert.equal(message.kek, kek);

  const extractible = await kekExtractible();
  assert.throws(
    () =>
      enveloppePrivilegiee(TYPES_PRIVILEGIES.ajouterMoyen, {
        moyen: "phrase",
        kek: extractible,
        parametresHex: parametresPhraseHex(),
        identifiantEmplacement: "b2b2b2b2b2b2b2b2",
      }),
    (erreur) => erreur.code === CODES_REFUS_COQUILLE.capaciteDansUnMessage,
  );
});

test("[portabilité] ajouterMoyen est refusé à l'arrivée pendant un geste long", () => {
  assert.equal(
    refusPendantUnGesteLong(TYPES_PRIVILEGIES.ajouterMoyen, 1),
    CODES_REFUS_COQUILLE.gesteEnCours,
  );
  assert.equal(refusPendantUnGesteLong(TYPES_PRIVILEGIES.ajouterMoyen, 0), null);
});

// --- 2. Gardes pures ------------------------------------------------------------------------------

test("[gardes] exigerRequeteDAjout accepte phrase et passkey valides et refuse tout écart", async () => {
  const kek = await kekDeLaPage(KEK_2);
  const phrase = exigerRequeteDAjout({
    moyen: "phrase",
    kek,
    parametresHex: parametresPhraseHex(),
    identifiantEmplacement: "b2b2b2b2b2b2b2b2",
  });
  assert.equal(phrase.moyen.typeKek, TYPES_KEK.phrase);
  assert.equal(phrase.identifiantEmplacement, "b2b2b2b2b2b2b2b2");

  const passkey = exigerRequeteDAjout({
    moyen: "webauthn-prf",
    kek,
    parametresHex: parametresPrfHex(),
    identifiantEmplacement: "c3c3c3c3c3c3c3c3",
  });
  assert.equal(passkey.moyen.typeKek, TYPES_KEK["webauthn-prf"]);

  // Type non admis (récupération ou inconnu)
  for (const moyen of ["recuperation", "harnais", "autre", null]) {
    assert.throws(
      () =>
        exigerRequeteDAjout({
          moyen,
          kek,
          parametresHex: parametresPhraseHex(),
          identifiantEmplacement: "b2b2b2b2b2b2b2b2",
        }),
      (erreur) => erreur.code === CODES_REFUS_COQUILLE.typeInconnu,
      `moyen=${String(moyen)}`,
    );
  }

  // KEK absente ou extractible
  const extractible = await kekExtractible();
  for (const mauvaiseKek of [null, undefined, {}, extractible]) {
    assert.throws(
      () =>
        exigerRequeteDAjout({
          moyen: "phrase",
          kek: mauvaiseKek,
          parametresHex: parametresPhraseHex(),
          identifiantEmplacement: "b2b2b2b2b2b2b2b2",
        }),
      (erreur) => erreur.code === CODES_REFUS_COQUILLE.capaciteDansUnMessage,
    );
  }

  // Identifiant mal formé
  for (const id of ["", "trop-court", "GGGGGGGGGGGGGGGG", null]) {
    assert.throws(
      () =>
        exigerRequeteDAjout({
          moyen: "phrase",
          kek,
          parametresHex: parametresPhraseHex(),
          identifiantEmplacement: id,
        }),
      (erreur) => erreur.code === CODES_REFUS_COQUILLE.messageMalforme,
      `id=${String(id)}`,
    );
  }

  // Paramètres Argon2id sous le plancher RFC 9106 (mémoire réduite) ou d'un autre type
  const faibles = encoderParametresPublics(TYPES_KEK.phrase, {
    version: 0x13,
    variante: 2,
    memoireKio: 1024,
    iterations: 1,
    parallelisme: 1,
    sel: tirerSelDePhrase(),
  });
  for (const mauvaisHex of ["", "zz", octetsEnHex(faibles), parametresPrfHex()]) {
    assert.throws(
      () =>
        exigerRequeteDAjout({
          moyen: "phrase",
          kek,
          parametresHex: mauvaisHex,
          identifiantEmplacement: "b2b2b2b2b2b2b2b2",
        }),
      (erreur) => erreur.code === DERIVATION_ERROR_CODES.parametresRefuses,
      `parametresHex=${mauvaisHex.slice(0, 16)}`,
    );
  }
});

test("[gardes] exigerMoyenAbsent refuse un type déjà présent dans l'enveloppe", () => {
  const apresRevocation = { emplacements: [{ typeKek: TYPES_KEK.recuperation }] };
  assert.doesNotThrow(() => exigerMoyenAbsent(apresRevocation, TYPES_KEK.phrase));
  assert.doesNotThrow(() => exigerMoyenAbsent(apresRevocation, TYPES_KEK["webauthn-prf"]));

  const avecPhrase = {
    emplacements: [{ typeKek: TYPES_KEK.recuperation }, { typeKek: TYPES_KEK.phrase }],
  };
  assert.throws(
    () => exigerMoyenAbsent(avecPhrase, TYPES_KEK.phrase),
    (erreur) => erreur.code === CODES_REFUS_COQUILLE.etapeHorsOrdre,
  );
  assert.doesNotThrow(() => exigerMoyenAbsent(avecPhrase, TYPES_KEK["webauthn-prf"]));
});

// --- 3. Worker de confiance réel ------------------------------------------------------------------

test("[worker] après révocation d'urgence, redonner une phrase et une passkey puis rouvrir avec chacune", async () => {
  const w = await workerDeverrouillage();
  // 1. Création par phrase KEK, puis création du code de récupération.
  await w.deverrouiller(await messageDePhrase({ kek: KEK }));
  const support = supportDe(w.banc, "coquille");
  const moyenRecup = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK,
  });
  const code = moyenRecup.rendre();
  await fermer(w);

  // 2. Ouverture par le code, puis révocation d'urgence : l'ancienne phrase disparaît.
  await w.deverrouiller(messageDeCode(code));
  await revoquerToutSauf({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: w.interne.kek,
  });
  const apresRevocation = await inventorierEnveloppe({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
  });
  assert.deepEqual(
    apresRevocation.emplacements.map((e) => e.typeKek),
    [TYPES_KEK.recuperation],
  );

  // 3. Ajout d'une nouvelle phrase (KEK_2).
  await w.ajouterUnMoyen(
    {
      moyen: "phrase",
      kek: await kekDeLaPage(KEK_2),
      parametresHex: parametresPhraseHex(),
      identifiantEmplacement: "b2b2b2b2b2b2b2b2",
    },
    "c-ajout-phrase",
  );
  const repPhrase = w.reponses.at(-1);
  assert.equal(repPhrase.type, TYPES_PRIVILEGIES.ajouterMoyenReponse);
  assert.equal(repPhrase.correlation, "c-ajout-phrase");
  assert.equal(repPhrase.corps.moyen, "phrase");
  assert.equal(repPhrase.corps.versionEnveloppe, apresRevocation.version + 1);
  assert.equal(repPhrase.corps.nombreEmplacements, 2);
  assert.equal(w.interne.version, repPhrase.corps.versionEnveloppe);

  // 4. Ajout d'une passkey (KEK_3).
  await w.ajouterUnMoyen(
    {
      moyen: "webauthn-prf",
      kek: await kekDeLaPage(KEK_3),
      parametresHex: parametresPrfHex(),
      identifiantEmplacement: "c3c3c3c3c3c3c3c3",
    },
    "c-ajout-passkey",
  );
  const repPasskey = w.reponses.at(-1);
  assert.equal(repPasskey.type, TYPES_PRIVILEGIES.ajouterMoyenReponse);
  assert.equal(repPasskey.corps.moyen, "webauthn-prf");
  assert.equal(repPasskey.corps.nombreEmplacements, 3);

  // 5. Verrouiller, puis rouvrir avec la NOUVELLE phrase, la passkey, et refuser l'ancienne phrase.
  await fermer(w);
  await assert.rejects(
    async () => w.deverrouiller(await messageDePhrase({ kek: KEK })),
    (erreur) => erreur.code === ENVELOPPE_ERROR_CODES.cleRefusee,
    "l'ancienne phrase révoquée reste refusée",
  );

  await w.deverrouiller(await messageDePhrase({ kek: KEK_2 }));
  assert.equal(w.interne.etat, ETATS_DU_VOLUME.ouvert, "la nouvelle phrase ouvre le coffre");

  await fermer(w);
  await w.deverrouiller({
    moyen: "webauthn-prf",
    kek: await kekDeLaPage(KEK_3),
    parametresHex: "",
    identifiantEmplacement: "c3c3c3c3c3c3c3c3",
  });
  assert.equal(w.interne.etat, ETATS_DU_VOLUME.ouvert, "la passkey ajoutée ouvre le coffre");
});

test("[worker] ajouterUnMoyen refuse coffre verrouillé, doublon et enveloppe pleine sans écrire", async () => {
  const w = await workerDeverrouillage();
  // Coffre verrouillé
  await w.ajouterUnMoyen(
    {
      moyen: "phrase",
      kek: await kekDeLaPage(KEK_2),
      parametresHex: parametresPhraseHex(),
      identifiantEmplacement: "b2b2b2b2b2b2b2b2",
    },
    "c-verrouille",
  );
  assert.equal(w.reponses.at(-1).code, CODES_REFUS_COQUILLE.volumeVerrouille);

  // Doublon : le coffre a déjà une phrase
  await w.deverrouiller(await messageDePhrase({ kek: KEK }));
  const avantDoublon = Buffer.from(w.banc.store.snapshot("coquille.cles"));
  await assert.rejects(
    async () =>
      w.ajouterUnMoyen({
        moyen: "phrase",
        kek: await kekDeLaPage(KEK_2),
        parametresHex: parametresPhraseHex(),
        identifiantEmplacement: "b2b2b2b2b2b2b2b2",
      }),
    (erreur) => erreur.code === CODES_REFUS_COQUILLE.etapeHorsOrdre,
  );
  assert.deepEqual(
    Buffer.from(w.banc.store.snapshot("coquille.cles")),
    avantDoublon,
    "aucun octet écrit sur un doublon",
  );

  // Enveloppe pleine (8 emplacements)
  const support = supportDe(w.banc, "coquille");
  for (let i = 0; i < 7; i += 1) {
    await ajouterEmplacement({
      support,
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      kek: KEK,
      kekNouvelle: Uint8Array.from({ length: 32 }, (_, j) => ((i + 2) * 17 + j) & 0xff),
      typeKek: TYPES_KEK.recuperation,
      parametres: new Uint8Array([i]),
      identifiantEmplacement: `000000000000000${i + 1}`,
    });
  }
  await assert.rejects(
    async () =>
      w.ajouterUnMoyen({
        moyen: "webauthn-prf",
        kek: await kekDeLaPage(KEK_3),
        parametresHex: parametresPrfHex(),
        identifiantEmplacement: "c3c3c3c3c3c3c3c3",
      }),
    (erreur) => erreur.code === ENVELOPPE_ERROR_CODES.pleine,
  );
});

// --- 4. Contrôleur de page (`monterLAjoutDeMoyen`) ------------------------------------------------

const IDS_AJOUT = [
  ["input", "saisie-nouvelle-phrase"],
  ["p", "nouvelle-phrase-conseil"],
  ["p", "nouvelle-phrase-aide"],
  ["button", "ajouter-phrase"],
  ["button", "ajouter-passkey"],
  ["p", "deverrouillage-attente"],
  ["p", "deverrouillage-refus"],
  ["p", "deverrouillage-etat"],
  ["p", "version-a-noter"],
  ["p", "ajout-moyen-etat"],
];

const attendre = () => new Promise((rendre) => setTimeout(rendre, 25));

function monterAjout({
  portes = {},
  demander,
  deriverNouvellePhrase,
  deriverNouvellePasskey,
} = {}) {
  const doc = documentFactice();
  doc.poser(IDS_AJOUT.map(([nom, id]) => [nom, { id }]));
  const etat = etatDeLaPhase("P", { moyen: "recuperation" });
  const appels = { phrase: [], passkey: 0, demande: [], modifier: 0 };
  monterLAjoutDeMoyen({
    racine: doc,
    demander:
      demander ??
      (async (type, corps) => {
        appels.demande.push([type, corps]);
        return {
          moyen: corps.moyen,
          versionEnveloppe: 5,
          nombreEmplacements: 2,
          etat: "ouvert",
          barrieres: 1,
        };
      }),
    deriverNouvellePhrase:
      deriverNouvellePhrase ??
      (async (appel) => {
        appels.phrase.push(appel);
        return {
          kek: { opaque: true },
          parametresHex: "aa",
          identifiantEmplacement: "b2b2b2b2b2b2b2b2",
        };
      }),
    deriverNouvellePasskey:
      deriverNouvellePasskey ??
      (async () => {
        appels.passkey += 1;
        return {
          kek: { opaque: true },
          parametresHex: "bb",
          identifiantEmplacement: "c3c3c3c3c3c3c3c3",
        };
      }),
    portes: {
      lirePublic: () => lirePublic(etat),
      modifier: (lanceur) => {
        appels.modifier += 1;
        void lanceur().catch(() => {});
        return { accepte: true, annonce: null };
      },
      ...portes,
    },
  });
  return { doc, appels };
}

test("[page] phrase trop faible : refusée par la même politique qu'à la création, sans dériver ni muter", async () => {
  const { doc, appels } = monterAjout();
  doc.getElementById("saisie-nouvelle-phrase").value = "courte";
  doc.getElementById("saisie-nouvelle-phrase").dispatchEvent(new doc.Evenement("input"));
  assert.match(doc.getElementById("nouvelle-phrase-conseil").textContent, /12 caractères/);
  assert.ok(doc.getElementById("nouvelle-phrase-aide").textContent.length > 0);

  doc.getElementById("ajouter-phrase").click();
  await attendre();
  assert.equal(appels.modifier, 0);
  assert.equal(appels.phrase.length, 0);
  assert.equal(appels.demande.length, 0);
  assert.match(
    doc.getElementById("deverrouillage-refus").textContent,
    new RegExp(CODE_PHRASE_FAIBLE),
  );
});

test("[page] nouvelle phrase valide : champ vidé avant dérivation, passe par modifier, phrase jamais envoyée au Worker", async () => {
  let valeurPendantDerivation = null;
  let docRef;
  const { doc, appels } = monterAjout({
    deriverNouvellePhrase: async ({ phrase }) => {
      valeurPendantDerivation = docRef.getElementById("saisie-nouvelle-phrase").value;
      assert.equal(phrase, PHRASE_VALIDE);
      return {
        kek: { opaque: true },
        parametresHex: "aa",
        identifiantEmplacement: "b2b2b2b2b2b2b2b2",
      };
    },
  });
  docRef = doc;
  doc.getElementById("saisie-nouvelle-phrase").value = PHRASE_VALIDE;
  doc.getElementById("ajouter-phrase").click();
  await attendre();

  assert.equal(valeurPendantDerivation, "", "le champ est vidé avant la dérivation");
  assert.equal(appels.modifier, 1);
  assert.equal(appels.demande.length, 1);
  const [type, corps] = appels.demande[0];
  assert.equal(type, "ajouterMoyen");
  assert.equal(corps.moyen, "phrase");
  assert.equal("phrase" in corps, false, "la phrase en clair ne part pas vers le Worker");
  assert.equal(doc.getElementById("deverrouillage-attente").textContent, "");
  assert.equal(doc.getElementById("ajout-moyen-etat").textContent, "ajout:ajoute:phrase:5");
  assert.match(doc.getElementById("version-a-noter").textContent, /5/);
});

test("[page] ajouter une passkey passe par modifier et publie l'ajout", async () => {
  const { doc, appels } = monterAjout();
  doc.getElementById("ajouter-passkey").click();
  await attendre();

  assert.equal(appels.modifier, 1);
  assert.equal(appels.passkey, 1);
  assert.equal(appels.demande[0][0], "ajouterMoyen");
  assert.equal(appels.demande[0][1].moyen, "webauthn-prf");
  assert.equal(doc.getElementById("ajout-moyen-etat").textContent, "ajout:ajoute:webauthn-prf:5");
  assert.match(doc.getElementById("version-a-noter").textContent, /5/);
});

test("[page] si modifier refuse, rien n'est dérivé ni envoyé", async () => {
  const { doc, appels } = monterAjout({
    portes: { modifier: () => ({ accepte: false, annonce: "lancement-annule-affichage" }) },
  });
  doc.getElementById("saisie-nouvelle-phrase").value = PHRASE_VALIDE;
  doc.getElementById("ajouter-phrase").click();
  doc.getElementById("ajouter-passkey").click();
  await attendre();

  assert.equal(appels.phrase.length, 0);
  assert.equal(appels.passkey, 0);
  assert.equal(appels.demande.length, 0);
});

test("[page] inventaire absent/refusé, erreur Worker et nœud manquant sont gérés proprement", async () => {
  // Inventaire pas encore lu
  const sans = monterAjout({ portes: { lirePublic: () => null } });
  sans.doc.getElementById("saisie-nouvelle-phrase").value = PHRASE_VALIDE;
  sans.doc.getElementById("ajouter-phrase").click();
  sans.doc.getElementById("ajouter-passkey").click();
  await attendre();
  assert.match(sans.doc.getElementById("deverrouillage-refus").textContent, /pas fini d'être lu/);
  assert.equal(sans.appels.modifier, 0);

  // Inventaire refusé
  const refuse = monterAjout({
    portes: {
      lirePublic: () => ({ present: true, refus: { code: CODES_REFUS_COQUILLE.coffreAnterieur } }),
    },
  });
  refuse.doc.getElementById("ajouter-phrase").click();
  refuse.doc.getElementById("ajouter-passkey").click();
  await attendre();
  assert.match(
    refuse.doc.getElementById("deverrouillage-refus").textContent,
    new RegExp(CODES_REFUS_COQUILLE.coffreAnterieur),
  );

  // Erreur Worker (code typé puis erreur sans code)
  const enEchec = monterAjout({
    demander: async () => {
      throw Object.assign(new Error("plein"), { code: ENVELOPPE_ERROR_CODES.pleine });
    },
  });
  enEchec.doc.getElementById("saisie-nouvelle-phrase").value = PHRASE_VALIDE;
  enEchec.doc.getElementById("ajouter-phrase").click();
  await attendre();
  assert.equal(
    enEchec.doc.getElementById("ajout-moyen-etat").textContent,
    `ajout:refuse:${ENVELOPPE_ERROR_CODES.pleine}`,
  );
  assert.match(
    enEchec.doc.getElementById("deverrouillage-refus").textContent,
    new RegExp(ENVELOPPE_ERROR_CODES.pleine),
  );

  const sansCode = monterAjout({
    deriverNouvellePasskey: async () => {
      throw new Error("annulation");
    },
  });
  sansCode.doc.getElementById("ajouter-passkey").click();
  await attendre();
  assert.equal(sansCode.doc.getElementById("ajout-moyen-etat").textContent, "ajout:refuse");

  // Nœud manquant
  assert.throws(
    () =>
      monterLAjoutDeMoyen({
        racine: documentFactice(),
        demander: async () => ({}),
        deriverNouvellePhrase: async () => ({}),
        deriverNouvellePasskey: async () => ({}),
        portes: { lirePublic: () => null, modifier: () => ({ accepte: false }) },
      }),
    /exige le nœud/,
  );
});

// --- 5. Parcours ----------------------------------------------------------------------------------

test("[parcours] l'accueil expose les blocs et gestes d'ajout de phrase et de passkey", () => {
  assert.ok(BLOCS.includes("ajouter-phrase"));
  assert.ok(BLOCS.includes("ajouter-passkey"));
  assert.ok(ECRANS.accueil.blocs.includes("ajouter-phrase"));
  assert.ok(ECRANS.accueil.blocs.includes("ajouter-passkey"));
  assert.ok(GESTES_LONGS.includes("ajouter-phrase"));
  assert.ok(GESTES_LONGS.includes("ajouter-passkey"));
  assert.match(MESSAGES.phraseAjoutee(5), /5/);
  assert.match(MESSAGES.passkeyAjoutee(5), /5/);
});
