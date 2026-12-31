import assert from "node:assert/strict";
import test from "node:test";

import { evaluerRequete } from "../../src/coquille/admission-applicative.mjs";
import {
  REPONSES_PRIVILEGIEES,
  TYPES_PRIVILEGIES,
  enveloppeDeMessage,
} from "../../src/coquille/contrat-de-messages.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { BLOCS, ECRANS } from "../../src/coquille/parcours.mjs";
import {
  FICHIER_DE_SAUVEGARDE,
  GESTES_DE_PORTABILITE,
  refusPendantUnGesteLong,
} from "../../src/coquille/portabilite-du-coffre.mjs";
import { lireLaPreuveDuVolume } from "../../src/coquille/preuve-de-la-feuille.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { executerRetraitDesCodes } from "../../src/coquille/retrait-des-codes.mjs";
import {
  CONFIRMATION_RETRAIT_CODES,
  monterLeRetraitDesCodes,
} from "../../src/coquille/retrait-des-codes-page.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { DERIVATION_ERROR_CODES } from "../../src/vm/derivation/derivation-errors.mjs";
import {
  ENVELOPPE_ERROR_CODES,
  TYPES_KEK,
  ajouterEmplacement,
  creerEnveloppe,
  inventorierEnveloppe,
  ouvrirEnveloppe,
} from "../../src/vm/enveloppe-de-cle.mjs";
import { creerMoyenDeRecuperation } from "../../src/vm/moyen-de-recuperation.mjs";
import { supportDouble, suiteDOctets } from "./support-enveloppe-double.mjs";

const DEK = suiteDOctets(0x41, 32);
const KEK_PHRASE = suiteDOctets(0x51, 32);
const KEK_PASSKEY = suiteDOctets(0x61, 32);

function backendMemoire({ echouerWrite = null, echouerFlush = null } = {}) {
  const memoire = new Uint8Array(4 * SECTOR_SIZE);
  let flushes = 0;
  return {
    get flushes() {
      return flushes;
    },
    async read(offset, length) {
      return memoire.slice(offset, offset + length);
    },
    async write(offset, octets) {
      if (echouerWrite !== null) throw echouerWrite;
      memoire.set(octets, offset);
    },
    async flush() {
      if (echouerFlush !== null) throw echouerFlush;
      flushes += 1;
    },
  };
}

async function contexteDeTest({
  ouvrirPar = "phrase",
  copiePresente = true,
  echouerRetraitCopie = null,
  echouerWritePreuve = null,
  echouerFlushPreuve = null,
} = {}) {
  const support = supportDouble();
  const creee = await creerEnveloppe({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
  });
  await ajouterEmplacement({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK_PHRASE,
    kekNouvelle: KEK_PASSKEY,
    typeKek: TYPES_KEK["webauthn-prf"],
  });
  const rec1 = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK_PHRASE,
  });
  const code1 = rec1.rendre();
  const rec2 = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK_PHRASE,
  });
  const code2 = rec2.rendre();

  const backend = backendMemoire({
    echouerWrite: echouerWritePreuve,
    echouerFlush: echouerFlushPreuve,
  });
  const interne = {
    etat: ETATS_DU_VOLUME.ouvert,
    kek: KEK_PHRASE,
    identifiantEmplacement: creee.identifiantEmplacement,
    typeEmplacement: TYPES_KEK.phrase,
    version: rec2.version,
    barrieres: 2,
    backend,
    eprouves: [],
  };
  if (ouvrirPar === "code1") {
    interne.identifiantEmplacement = rec1.identifiantEmplacement;
    interne.typeEmplacement = TYPES_KEK.recuperation;
  }

  let copie = copiePresente;
  let moyenOublie = 0;
  let barrieresAnnoncees = 0;
  const refusPublies = [];
  const reponses = [];

  const contexte = {
    interne,
    support: () => support,
    prim: {
      observer: async (nom) => ({ present: nom === FICHIER_DE_SAUVEGARDE && copie }),
      retirer: async (nom) => {
        if (echouerRetraitCopie !== null) throw echouerRetraitCopie;
        if (nom === FICHIER_DE_SAUVEGARDE) copie = false;
        return true;
      },
    },
    oublierLeMoyenRetenu: () => {
      moyenOublie += 1;
    },
    annoncerLaBarriere: () => {
      barrieresAnnoncees += 1;
    },
    repondreRefus: (erreur, correlation) => {
      refusPublies.push({ erreur, correlation });
    },
    repondre: (type, correlation, corps) => {
      reponses.push({ type, correlation, corps });
      return corps;
    },
  };

  return {
    contexte,
    support,
    backend,
    code1,
    code2,
    id1: rec1.identifiantEmplacement,
    id2: rec2.identifiantEmplacement,
    get copie() {
      return copie;
    },
    get moyenOublie() {
      return moyenOublie;
    },
    get barrieresAnnoncees() {
      return barrieresAnnoncees;
    },
    refusPublies,
    reponses,
  };
}

test("#218 : contrat privilégié, port applicatif et geste long", () => {
  assert.equal(TYPES_PRIVILEGIES.retirerAutresCodes, "vault.coquille.retirer-les-autres-codes");
  assert.equal(
    TYPES_PRIVILEGIES.retirerAutresCodesReponse,
    "vault.coquille.retirer-les-autres-codes-reponse",
  );
  assert.equal(REPONSES_PRIVILEGIEES.has(TYPES_PRIVILEGIES.retirerAutresCodesReponse), true);
  assert.equal(GESTES_DE_PORTABILITE.has(TYPES_PRIVILEGIES.retirerAutresCodes), true);

  // Refusé sur le port restreint applicatif.
  const verdict = evaluerRequete(
    enveloppeDeMessage(TYPES_PRIVILEGIES.retirerAutresCodes, { correlation: "c-app" }),
  );
  assert.equal(verdict.admise, false);
  assert.equal(verdict.code, CODES_REFUS_COQUILLE.portPrivilegie);

  // Refusé pendant un geste long.
  assert.equal(
    refusPendantUnGesteLong(TYPES_PRIVILEGIES.retirerAutresCodes, 1),
    CODES_REFUS_COQUILLE.gesteEnCours,
  );
  assert.equal(refusPendantUnGesteLong(TYPES_PRIVILEGIES.retirerAutresCodes, 0), null);
});

test("#218 : Worker — retrait nominal (ouvert par phrase) : preuve inscrite + barrière, copie retirée, moyenRetenu oublié, aucun identifiant publié", async () => {
  const env = await contexteDeTest({ ouvrirPar: "phrase", copiePresente: true });
  const corps = await executerRetraitDesCodes(env.contexte, { code: env.code2 }, "corr-1");

  assert.equal(env.reponses.length, 1);
  assert.equal(env.reponses[0].type, TYPES_PRIVILEGIES.retirerAutresCodesReponse);
  assert.equal(corps.nombreRetires, 1);
  assert.equal(corps.nombreRestants, 3);
  assert.deepEqual(corps.retires, { recuperation: 1 });
  assert.deepEqual(corps.restants, { phrase: 1, "webauthn-prf": 1, recuperation: 1 });
  assert.equal(corps.copieDeSauvegardeRetiree, true);
  assert.equal(corps.copieDeSauvegardeEnErreur, false);
  assert.equal(corps.preuveInscrite, true);
  assert.equal(corps.feuilleEprouvee, true);
  assert.equal(env.copie, false);
  assert.equal(env.moyenOublie, 1);
  assert.equal(env.backend.flushes, 1);
  assert.equal(env.barrieresAnnoncees, 1);
  assert.equal(env.contexte.interne.barrieres, 3);
  assert.equal(env.contexte.interne.version, corps.versionEnveloppe);

  // Aucun identifiant d'emplacement ni code ne fuit dans la réponse.
  const json = JSON.stringify(corps);
  assert.equal(json.includes(env.id1), false);
  assert.equal(json.includes(env.id2), false);
  assert.equal(json.includes(env.code2), false);

  // La preuve du code gardé est bien écrite dans le secteur 1.
  const lue = await lireLaPreuveDuVolume(env.backend);
  assert.deepEqual(lue.identifiants, [env.id2]);

  // La session reste utilisable (KEK de session toujours valable).
  await ouvrirEnveloppe({
    support: env.support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: env.contexte.interne.kek,
  });
});

test("#218 [HIGH-1] : ouvert par code1, garder code2 (un AUTRE code) est REFUSÉ sans toucher l'enveloppe", async () => {
  const env = await contexteDeTest({ ouvrirPar: "code1" });
  const avant = env.support.contenu.slice();

  await assert.rejects(
    () => executerRetraitDesCodes(env.contexte, { code: env.code2 }, "corr-h1"),
    (erreur) => erreur.code === CODES_REFUS_COQUILLE.etapeHorsOrdre,
  );
  assert.deepEqual(env.support.contenu, avant, "aucun octet écrit sur tentative d'escalade");
  assert.equal(env.copie, true);
  assert.equal(env.reponses.length, 0);
});

test("#218 [HIGH-1] : ouvert par code1, garder code1 (son propre code de session) RÉUSSIT", async () => {
  const env = await contexteDeTest({ ouvrirPar: "code1" });
  const corps = await executerRetraitDesCodes(env.contexte, { code: env.code1 }, "corr-ok");

  assert.equal(corps.nombreRetires, 1);
  assert.equal(corps.nombreRestants, 3);
  assert.equal(corps.preuveInscrite, true);
  const inventaire = await inventorierEnveloppe({
    support: env.support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
  });
  assert.equal(
    inventaire.emplacements.some((e) => e.identifiantEmplacement === env.id1),
    true,
  );
  assert.equal(
    inventaire.emplacements.some((e) => e.identifiantEmplacement === env.id2),
    false,
  );
});

test("#218 : refus sur coffre verrouillé, code mal recopié et rejeu (plancher de version)", async () => {
  const env = await contexteDeTest();
  env.contexte.interne.etat = ETATS_DU_VOLUME.verrouille;
  await assert.rejects(
    () => executerRetraitDesCodes(env.contexte, { code: env.code1 }, "c-lock"),
    (e) => e.code === CODES_REFUS_COQUILLE.volumeVerrouille,
  );

  env.contexte.interne.etat = ETATS_DU_VOLUME.ouvert;
  await assert.rejects(
    () => executerRetraitDesCodes(env.contexte, { code: "pas-un-code" }, "c-bad"),
    (e) => e.code === DERIVATION_ERROR_CODES.codeMalRecopie,
  );

  // Plancher plus haut que la version réelle -> VAULT_ENVELOPPE_REJEU
  env.contexte.interne.version = 999;
  await assert.rejects(
    () => executerRetraitDesCodes(env.contexte, { code: env.code1 }, "c-rejeu"),
    (e) => e.code === ENVELOPPE_ERROR_CODES.rejeu,
  );
});

test("#218 [HIGH-2] : échec de la preuve ou de sa barrière APRÈS mutation — révocation dite honnêtement, erreur publiée", async () => {
  const pannePreuve = Object.assign(new Error("disque-occupe"), { code: "VAULT_STORAGE_IO" });
  const env = await contexteDeTest({ echouerFlushPreuve: pannePreuve });

  const corps = await executerRetraitDesCodes(env.contexte, { code: env.code2 }, "corr-p");
  assert.equal(corps.nombreRetires, 1);
  assert.equal(corps.preuveInscrite, false);
  assert.equal(env.refusPublies.length, 1);
  assert.equal(env.refusPublies[0].erreur, pannePreuve);
  assert.equal(env.moyenOublie, 1);
});

test("#218 [HIGH-2] : échec du retrait de coquille-sauvegarde APRÈS mutation — révocation dite honnêtement, erreur publiée", async () => {
  const panneCopie = Object.assign(new Error("retrait-refuse"), { code: "VAULT_STORAGE_IO" });
  const env = await contexteDeTest({ echouerRetraitCopie: panneCopie });

  const corps = await executerRetraitDesCodes(env.contexte, { code: env.code2 }, "corr-c");
  assert.equal(corps.nombreRetires, 1);
  assert.equal(corps.copieDeSauvegardeRetiree, false);
  assert.equal(corps.copieDeSauvegardeEnErreur, true);
  assert.equal(env.refusPublies.length, 1);
  assert.equal(env.refusPublies[0].erreur, panneCopie);
});

function elementFictif(id, { value = "", hidden = false } = {}) {
  const ecouteurs = new Map();
  let focusCount = 0;
  const attrs = new Map();
  return {
    id,
    value,
    hidden,
    textContent: "",
    get focusCount() {
      return focusCount;
    },
    focus() {
      focusCount += 1;
    },
    setAttribute(cle, val) {
      attrs.set(cle, String(val));
    },
    removeAttribute(cle) {
      attrs.delete(cle);
    },
    getAttribute(cle) {
      return attrs.get(cle) ?? null;
    },
    addEventListener(type, fn) {
      if (!ecouteurs.has(type)) ecouteurs.set(type, []);
      ecouteurs.get(type).push(fn);
    },
    declencher(type, evenement = {}) {
      for (const fn of ecouteurs.get(type) ?? []) {
        fn({ preventDefault() {}, ...evenement });
      }
    },
  };
}

test("#218 : contrôleur de page — confirmation en deux temps, Échap, effacement du champ, modifierEtAttendre et retrait du lien blob:", async () => {
  const env = await contexteDeTest();
  const noeuds = new Map(
    [
      elementFictif("saisie-code-garde"),
      elementFictif("retirer-codes-decoupe"),
      elementFictif("retirer-codes-verdict"),
      elementFictif("demander-retrait-codes"),
      elementFictif("retrait-codes-confirmation", { hidden: true }),
      elementFictif("retrait-codes-confirmation-texte"),
      elementFictif("retrait-codes-annuler"),
      elementFictif("retrait-codes-oui"),
      elementFictif("retrait-codes-etat"),
      elementFictif("retrait-codes-refus"),
      elementFictif("version-a-noter"),
    ].map((n) => [n.id, n]),
  );
  const racine = { querySelector: (sel) => noeuds.get(sel.replace(/^#/, "")) ?? null };

  const demandes = [];
  let liensRetires = 0;
  let modifiersAppeles = 0;
  const rapport = { portabilite: { sauvegarde: null, restauration: null, revocation: null } };

  monterLeRetraitDesCodes({
    racine,
    demander: async (type, corps) => {
      demandes.push({ type, corps });
      return {
        versionEnveloppe: 5,
        nombreRetires: 2,
        nombreRestants: 3,
        restants: { phrase: 1, "webauthn-prf": 1, recuperation: 1 },
        retires: { recuperation: 2 },
        copieDeSauvegardeRetiree: true,
        copieDeSauvegardeEnErreur: false,
        preuveInscrite: true,
        feuilleEprouvee: true,
      };
    },
    portes: {
      modifier: (lanceur) => {
        modifiersAppeles += 1;
        void lanceur();
        return { accepte: true };
      },
    },
    retirerLeLien: () => {
      liensRetires += 1;
    },
    rapport,
    publier: () => {},
  });

  // 1. Clic avec saisie vide/invalide : refuse, n'ouvre pas la confirmation, n'envoie rien.
  noeuds.get("saisie-code-garde").value = "ABCD";
  noeuds.get("demander-retrait-codes").declencher("click");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, true);
  assert.equal(demandes.length, 0);
  assert.ok(noeuds.get("retrait-codes-refus").textContent.length > 0);

  // 2. Saisie d'un code valide + clic : ouvre la confirmation, focus sur Annuler, n'envoie rien.
  noeuds.get("saisie-code-garde").value = env.code2;
  noeuds.get("saisie-code-garde").declencher("input");
  noeuds.get("demander-retrait-codes").declencher("click");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, false);
  assert.equal(noeuds.get("retrait-codes-annuler").focusCount, 1);
  assert.equal(demandes.length, 0);
  assert.match(CONFIRMATION_RETRAIT_CODES, /phrase|passkey/i);
  assert.match(CONFIRMATION_RETRAIT_CODES, /numéro/i);
  assert.match(CONFIRMATION_RETRAIT_CODES, /sauvegardes/i);

  // 3. Échap ferme la confirmation, rend le focus, n'envoie rien.
  noeuds.get("retrait-codes-confirmation").declencher("keydown", { key: "Escape" });
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, true);
  assert.equal(noeuds.get("demander-retrait-codes").focusCount, 1);
  assert.equal(demandes.length, 0);

  // 4. Réouvrir puis cliquer « Oui » : efface le champ avant l'envoi, passe par modifier, retire le lien blob:.
  noeuds.get("demander-retrait-codes").declencher("click");
  noeuds.get("retrait-codes-oui").declencher("click");
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(noeuds.get("saisie-code-garde").value, "", "le code est effacé du champ");
  assert.equal(modifiersAppeles, 1, "passe par modifierEtAttendre (C2-3)");
  assert.equal(demandes.length, 1);
  assert.equal(demandes[0].type, "retirerAutresCodes");
  assert.equal(liensRetires, 1, "MEDIUM-1 : le lien blob: de sauvegarde est retiré");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, true);
  assert.match(noeuds.get("version-a-noter").textContent, /5/);
  assert.match(noeuds.get("retrait-codes-etat").textContent, /^retrait-codes:fait:version-5/);
  assert.equal(rapport.portabilite.retraitDesCodes.versionEnveloppe, 5);
});

test("#218 : le bloc retirer-codes est déclaré dans BLOCS et sur l'écran accueil uniquement", () => {
  assert.equal(BLOCS.includes("retirer-codes"), true);
  assert.equal(ECRANS.accueil.blocs.includes("retirer-codes"), true);
  assert.equal(ECRANS.revoquer.blocs.includes("retirer-codes"), false);
});

test("#218 : Worker — refus sans emplacement de récupération et erreur pendant la mutation", async () => {
  // Enveloppe SANS code de récupération -> VAULT_COQUILLE_TYPE_INCONNU.
  const supportSansCode = supportDouble();
  await creerEnveloppe({
    support: supportSansCode,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    dek: DEK,
    kek: KEK_PHRASE,
    typeKek: TYPES_KEK.phrase,
  });
  const env = await contexteDeTest();
  const contexteSansCode = {
    ...env.contexte,
    interne: { ...env.contexte.interne, version: 1 },
    support: () => supportSansCode,
  };
  await assert.rejects(
    () => executerRetraitDesCodes(contexteSansCode, { code: env.code1 }, "c-sans"),
    (e) => e.code === CODES_REFUS_COQUILLE.typeInconnu,
  );

  // Erreur pendant `revoquerCodesSauf` -> moyenRetenu oublié, refus propagé, jamais de succès.
  const envPanne = await contexteDeTest();
  const supportCasse = supportDouble({ octets: envPanne.support.contenu, couperAvant: 1 });
  const contextePanne = { ...envPanne.contexte, support: () => supportCasse };
  await assert.rejects(() =>
    executerRetraitDesCodes(contextePanne, { code: envPanne.code2 }, "c-panne"),
  );
  assert.equal(envPanne.moyenOublie, 1);
  assert.equal(envPanne.reponses.length, 0);
});

test("#218 : contrôleur de page — nœuds absents, saisie invalide, Annuler, porte fermée et refus Worker", async () => {
  // Nœuds absents -> poignée inerte sans lever.
  const inerte = monterLeRetraitDesCodes({
    racine: { querySelector: () => null },
    demander: async () => ({}),
    portes: { modifier: () => ({ accepte: true }) },
    retirerLeLien: () => {},
    rapport: {},
    publier: () => {},
  });
  inerte.fermerLaConfirmation();

  const env = await contexteDeTest();
  const noeuds = new Map(
    [
      elementFictif("saisie-code-garde"),
      elementFictif("retirer-codes-decoupe"),
      elementFictif("retirer-codes-verdict"),
      elementFictif("demander-retrait-codes"),
      elementFictif("retrait-codes-confirmation", { hidden: true }),
      elementFictif("retrait-codes-confirmation-texte"),
      elementFictif("retrait-codes-annuler"),
      elementFictif("retrait-codes-oui"),
      elementFictif("retrait-codes-etat"),
      elementFictif("retrait-codes-refus"),
      elementFictif("version-a-noter"),
    ].map((n) => [n.id, n]),
  );
  const racine = { querySelector: (sel) => noeuds.get(sel.replace(/^#/, "")) ?? null };
  let accepterModifier = false;
  let erreurWorker = null;
  const rapport = {};

  monterLeRetraitDesCodes({
    racine,
    demander: async () => {
      if (erreurWorker !== null) throw erreurWorker;
      return {};
    },
    portes: {
      modifier: (lanceur) => {
        if (!accepterModifier) return { accepte: false };
        lanceur().catch(() => {});
        return { accepte: true };
      },
    },
    retirerLeLien: () => {},
    rapport,
    publier: () => {},
  });

  // Saisie avec caractère hors table -> aria-invalid="true".
  noeuds.get("saisie-code-garde").value = "@@@@";
  noeuds.get("saisie-code-garde").declencher("input");
  assert.equal(noeuds.get("saisie-code-garde").getAttribute("aria-invalid"), "true");

  // Saisie valide -> ouvrir -> modifier le champ ferme la confirmation.
  noeuds.get("saisie-code-garde").value = env.code2;
  noeuds.get("saisie-code-garde").declencher("input");
  assert.equal(noeuds.get("saisie-code-garde").getAttribute("aria-invalid"), null);
  noeuds.get("demander-retrait-codes").declencher("click");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, false);
  noeuds.get("saisie-code-garde").declencher("input");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, true);

  // Bouton Annuler referme et rend le focus.
  noeuds.get("demander-retrait-codes").declencher("click");
  noeuds.get("retrait-codes-annuler").declencher("click");
  assert.equal(noeuds.get("retrait-codes-confirmation").hidden, true);

  // Clic sur Oui quand modifier refuse (accepte: false).
  noeuds.get("demander-retrait-codes").declencher("click");
  noeuds.get("retrait-codes-oui").declencher("click");
  await new Promise((r) => setTimeout(r, 10));
  assert.match(noeuds.get("retrait-codes-etat").textContent, /etape-hors-ordre|ETAPE_HORS_ORDRE/i);

  // Clic sur Oui avec erreur Worker typée puis sans code.
  accepterModifier = true;
  erreurWorker = Object.assign(new Error("cle"), { code: ENVELOPPE_ERROR_CODES.cleRefusee });
  noeuds.get("saisie-code-garde").value = env.code2;
  noeuds.get("demander-retrait-codes").declencher("click");
  noeuds.get("retrait-codes-oui").declencher("click");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rapport.portabilite.retraitDesCodes.refus, ENVELOPPE_ERROR_CODES.cleRefusee);

  erreurWorker = new Error("panne-brute");
  noeuds.get("saisie-code-garde").value = env.code2;
  noeuds.get("demander-retrait-codes").declencher("click");
  noeuds.get("retrait-codes-oui").declencher("click");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rapport.portabilite.retraitDesCodes.refus, CODES_REFUS_COQUILLE.gesteRompu);

  // Clic sur Oui alors que le champ a été vidé manuellement.
  noeuds.get("saisie-code-garde").value = "";
  noeuds.get("retrait-codes-oui").declencher("click");
  assert.match(noeuds.get("retrait-codes-etat").textContent, /refuse/);
});
