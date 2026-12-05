import assert from "node:assert/strict";
import test from "node:test";

import { ouvrirParLeCode } from "../../src/coquille/ouverture-par-le-code.mjs";
import { derivateurRecuperation } from "../../src/vm/derivation/derivateur-recuperation.mjs";
import {
  EMPLACEMENTS_MAX,
  ENVELOPPE_ERROR_CODES,
  TYPES_KEK,
  ajouterEmplacement,
  creerEnveloppe,
  inventorierEnveloppe,
  ouvrirEnveloppe,
  revoquerCodesSauf,
} from "../../src/vm/enveloppe-de-cle.mjs";
import { isEnveloppeError } from "../../src/vm/enveloppe/enveloppe-errors.mjs";
import { PAGE_OCTETS, offsetDePage } from "../../src/vm/enveloppe/fichier-enveloppe.mjs";
import { identifiantEmplacementEnOctets } from "../../src/vm/enveloppe/identite-enveloppe.mjs";
import { creerMoyenDeRecuperation } from "../../src/vm/moyen-de-recuperation.mjs";
import { identifiantDeVolume, supportDouble, suiteDOctets } from "./support-enveloppe-double.mjs";

const VOLUME = identifiantDeVolume(0x21);
const DEK = suiteDOctets(0x30, 32);
const KEK_PHRASE = suiteDOctets(0x81, 32);
const KEK_PASSKEY = suiteDOctets(0x92, 32);
const KEK_INCONNUE = suiteDOctets(0xff, 32);

function contientSousSuite(meule, aiguille) {
  if (aiguille.byteLength === 0 || aiguille.byteLength > meule.byteLength) return false;
  for (let i = 0; i <= meule.byteLength - aiguille.byteLength; i += 1) {
    let ok = true;
    for (let j = 0; j < aiguille.byteLength; j += 1) {
      if (meule[i + j] !== aiguille[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

async function enveloppeAvecPhrasePasskeyEtDeuxCodes() {
  const support = supportDouble();
  await creerEnveloppe({
    support,
    identifiantVolume: VOLUME,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
    parametres: suiteDOctets(0x11, 24),
  });
  await ajouterEmplacement({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
    kekNouvelle: KEK_PASSKEY,
    typeKek: TYPES_KEK["webauthn-prf"],
    parametres: suiteDOctets(0x22, 32),
  });
  const rec1 = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
  });
  const code1 = rec1.rendre();
  const rec2 = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
  });
  const code2 = rec2.rendre();
  return {
    support,
    code1,
    code2,
    id1: rec1.identifiantEmplacement,
    id2: rec2.identifiantEmplacement,
  };
}

test("#218 : revoquerCodesSauf garde le code qui ouvre + phrase + passkey, et retire les autres type 4", async () => {
  const { support, code1, code2, id1, id2 } = await enveloppeAvecPhrasePasskeyEtDeuxCodes();
  const inventaireAvant = await inventorierEnveloppe({ support, identifiantVolume: VOLUME });
  const emplacementRetire = inventaireAvant.emplacements.find(
    (e) => e.identifiantEmplacement === id1,
  );
  assert.ok(emplacementRetire, "le premier emplacement de récupération existe avant le retrait");

  const ouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: VOLUME,
    code: code2,
    sansEmplacement: () => new Error("sans"),
  });
  ouverte.dek.fill(0);

  const gestesAvant = support.gestes;
  const resultat = await revoquerCodesSauf({
    support,
    identifiantVolume: VOLUME,
    kek: ouverte.kek,
  });

  // Quatre gestes : publier la page neuve, barrière, effacer la page libérée, barrière.
  assert.equal(support.gestes - gestesAvant, 4);
  assert.equal(resultat.version, inventaireAvant.version + 1);
  assert.equal(resultat.nombreEmplacements, 3);

  const inventaireApres = await inventorierEnveloppe({ support, identifiantVolume: VOLUME });
  assert.deepEqual(
    inventaireApres.emplacements.map((e) => e.typeKek),
    [TYPES_KEK.phrase, TYPES_KEK["webauthn-prf"], TYPES_KEK.recuperation],
  );
  assert.equal(inventaireApres.emplacements[2].identifiantEmplacement, id2);

  // Phrase, passkey et code gardé ouvrent toujours.
  await ouvrirEnveloppe({ support, identifiantVolume: VOLUME, kek: KEK_PHRASE });
  await ouvrirEnveloppe({ support, identifiantVolume: VOLUME, kek: KEK_PASSKEY });
  const rouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: VOLUME,
    code: code2,
    sansEmplacement: () => new Error("sans"),
  });
  assert.deepEqual(rouverte.dek, DEK);
  rouverte.dek.fill(0);

  // Le code retiré est refusé sous VAULT_ENVELOPPE_CLE_REFUSEE.
  await assert.rejects(
    () =>
      ouvrirParLeCode({
        support,
        identifiantVolume: VOLUME,
        code: code1,
        sansEmplacement: () => new Error("sans"),
      }),
    (erreur) => isEnveloppeError(erreur, ENVELOPPE_ERROR_CODES.cleRefusee),
  );

  // Fouille d'octets : ni l'identifiant ni les paramètres du code retiré ne subsistent sur AUCUNE des deux pages.
  const octets = support.contenu;
  assert.equal(contientSousSuite(octets, identifiantEmplacementEnOctets(id1)), false);
  assert.equal(contientSousSuite(octets, emplacementRetire.parametres), false);

  // La page libérée est entièrement à zéro (4096 octets).
  const page0 = octets.subarray(offsetDePage(0), offsetDePage(0) + PAGE_OCTETS);
  const page1 = octets.subarray(offsetDePage(1), offsetDePage(1) + PAGE_OCTETS);
  const unePageEstVide = page0.every((b) => b === 0) || page1.every((b) => b === 0);
  assert.equal(unePageEstVide, true, "la page libérée doit être entièrement effacée");
});

test("#218 : revoquerCodesSauf refuse une KEK inconnue ou une KEK non-récupération (phrase)", async () => {
  const { support } = await enveloppeAvecPhrasePasskeyEtDeuxCodes();
  const avant = support.contenu.slice();

  await assert.rejects(
    () => revoquerCodesSauf({ support, identifiantVolume: VOLUME, kek: KEK_INCONNUE }),
    (erreur) => isEnveloppeError(erreur, ENVELOPPE_ERROR_CODES.cleRefusee),
  );
  // Une KEK de phrase NE peut pas retirer tous les codes de récupération.
  await assert.rejects(
    () => revoquerCodesSauf({ support, identifiantVolume: VOLUME, kek: KEK_PHRASE }),
    (erreur) => isEnveloppeError(erreur, ENVELOPPE_ERROR_CODES.cleRefusee),
  );
  assert.deepEqual(support.contenu, avant, "aucun octet écrit sur refus");
});

test("#218 : revoquerCodesSauf admet un seul code de récupération et applique versionMinimale", async () => {
  const support = supportDouble();
  await creerEnveloppe({
    support,
    identifiantVolume: VOLUME,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
  });
  const rec = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
  });
  const code = rec.rendre();
  const ouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: VOLUME,
    code,
    sansEmplacement: () => new Error("sans"),
  });
  ouverte.dek.fill(0);

  // Plancher plus haut que la version courante -> VAULT_ENVELOPPE_REJEU
  await assert.rejects(
    () =>
      revoquerCodesSauf({
        support,
        identifiantVolume: VOLUME,
        kek: ouverte.kek,
        versionMinimale: ouverte.version + 1,
      }),
    (erreur) => isEnveloppeError(erreur, ENVELOPPE_ERROR_CODES.rejeu),
  );

  // Un seul code présent -> admis, avance la version, efface la page libérée.
  const resultat = await revoquerCodesSauf({
    support,
    identifiantVolume: VOLUME,
    kek: ouverte.kek,
    versionMinimale: ouverte.version,
  });
  assert.equal(resultat.version, ouverte.version + 1);
  assert.equal(resultat.nombreEmplacements, 2);
});

test("#218 : le compte d'appels AEAD est ÉGAL pour un code retiré et un code inconnu", async () => {
  const { support, code1, code2 } = await enveloppeAvecPhrasePasskeyEtDeuxCodes();
  // Un troisième code étranger (valide syntaxiquement, généré sur un autre support).
  const autreSupport = supportDouble();
  await creerEnveloppe({
    support: autreSupport,
    identifiantVolume: VOLUME,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
  });
  const codeInconnu = (
    await creerMoyenDeRecuperation({
      support: autreSupport,
      identifiantVolume: VOLUME,
      kek: KEK_PHRASE,
    })
  ).rendre();

  const ouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: VOLUME,
    code: code2,
    sansEmplacement: () => new Error("sans"),
  });
  ouverte.dek.fill(0);
  await revoquerCodesSauf({ support, identifiantVolume: VOLUME, kek: ouverte.kek });

  const originalDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  async function compterDecrypt(code) {
    let appels = 0;
    crypto.subtle.decrypt = (...args) => {
      appels += 1;
      return originalDecrypt(...args);
    };
    try {
      await ouvrirParLeCode({
        support,
        identifiantVolume: VOLUME,
        code,
        derivateur: derivateurRecuperation(),
        sansEmplacement: () => new Error("sans"),
      });
      assert.fail("devait refuser");
    } catch (erreur) {
      assert.equal(erreur.code, ENVELOPPE_ERROR_CODES.cleRefusee);
      return appels;
    } finally {
      crypto.subtle.decrypt = originalDecrypt;
    }
  }

  const appelsRetire = await compterDecrypt(code1);
  const appelsInconnu = await compterDecrypt(codeInconnu);
  assert.ok(appelsRetire >= 1);
  assert.equal(appelsRetire, appelsInconnu);
});

test("#218 : libère de la place sur une enveloppe pleine (8 emplacements) sans toucher phrase ni passkey", async () => {
  const support = supportDouble();
  await creerEnveloppe({
    support,
    identifiantVolume: VOLUME,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
  });
  await ajouterEmplacement({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
    kekNouvelle: KEK_PASSKEY,
    typeKek: TYPES_KEK["webauthn-prf"],
  });
  let dernierCode = null;
  for (let i = 0; i < EMPLACEMENTS_MAX - 2; i += 1) {
    const rec = await creerMoyenDeRecuperation({
      support,
      identifiantVolume: VOLUME,
      kek: KEK_PHRASE,
    });
    dernierCode = rec.rendre();
  }
  const pleine = await inventorierEnveloppe({ support, identifiantVolume: VOLUME });
  assert.equal(pleine.emplacements.length, EMPLACEMENTS_MAX);

  const ouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: VOLUME,
    code: dernierCode,
    sansEmplacement: () => new Error("sans"),
  });
  ouverte.dek.fill(0);
  const resultat = await revoquerCodesSauf({
    support,
    identifiantVolume: VOLUME,
    kek: ouverte.kek,
  });
  assert.equal(resultat.nombreEmplacements, 3);

  // On peut de nouveau ajouter un code de récupération sans VAULT_ENVELOPPE_PLEINE.
  const nouveau = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: VOLUME,
    kek: KEK_PHRASE,
  });
  assert.equal(typeof nouveau.rendre(), "string");
});
