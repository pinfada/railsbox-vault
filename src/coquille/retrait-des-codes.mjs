// RETIRER LES AUTRES CODES DE RÉCUPÉRATION (#218, ADR 0020, 0025, 0026, 0027, 0039, 0061) : la
// transaction du Worker de confiance, en module pur (primitives injectées) pour que la campagne de
// mutation l'éprouve sous Node.
//
// ## Deux gardes ajoutées par le contre-examen de sécurité du lot C
//
//  1. **Aucune autorité nouvelle sur onglet ouvert (HIGH-1)** : si la séance a été ouverte par un
//     code de récupération (type 4), seul CE code-là peut être gardé.
//  2. **Transaction explicite sous erreur à chaque étape (HIGH-2)** : une fois `revoquerCodesSauf`
//     acquittée, la révocation est EFFECTIVE sur le support ; un échec ultérieur (inscription de la
//     preuve, barrière, retrait de la copie résiduelle `coquille-sauvegarde`) est publié et signalé
//     dans la réponse sans jamais cacher le nouveau numéro de version ni avaler l'erreur.

import { TYPES_PRIVILEGIES } from "./contrat-de-messages.mjs";
import { ETATS_DU_VOLUME } from "./etat-de-la-coquille.mjs";
import { IDENTIFIANT_DU_COFFRE } from "./identites-du-coffre.mjs";
import { ouvrirParLeCode } from "./ouverture-par-le-code.mjs";
import { FICHIER_DE_SAUVEGARDE, bilanDeRevocation } from "./portabilite-du-coffre.mjs";
import { feuilleConstatee, inscrireLaPreuve } from "./preuve-de-la-feuille.mjs";
import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { inventorierEnveloppe, revoquerCodesSauf } from "../vm/enveloppe-de-cle.mjs";
import { TYPES_KEK } from "../vm/enveloppe/identite-enveloppe.mjs";

function refus(code, message = code) {
  return Object.assign(new Error(message), { code });
}

/**
 * Retire une éventuelle copie résiduelle `coquille-sauvegarde` avant d'acquitter une révocation
 * (partagée avec `revoquer` dans `public/portabilite-du-worker.mjs`).
 */
export async function retirerCopieResiduelle(prim) {
  const presente = (await prim.observer(FICHIER_DE_SAUVEGARDE)).present;
  if (presente) await prim.retirer(FICHIER_DE_SAUVEGARDE);
  return presente;
}

/**
 * Empêche une séance ouverte par un code de récupération de retirer son propre emplacement (HIGH-1).
 */
export function exigerCompatibiliteDeSession(interne, identifiantGarde) {
  if (
    interne.typeEmplacement === TYPES_KEK.recuperation &&
    interne.identifiantEmplacement !== null &&
    identifiantGarde !== interne.identifiantEmplacement
  ) {
    throw refus(
      CODES_REFUS_COQUILLE.etapeHorsOrdre,
      "Ce coffre a été ouvert avec un autre code de récupération : verrouillez puis rouvrez avec le code que vous voulez garder.",
    );
  }
}

async function inscrirePreuveApresRetrait(contexte, identifiantGarde) {
  const { interne } = contexte;
  if (interne.backend === null) return false;
  try {
    const suite = await inscrireLaPreuve(interne.backend, interne.eprouves ?? [], identifiantGarde);
    await interne.backend.flush();
    interne.barrieres += 1;
    contexte.annoncerLaBarriere();
    interne.eprouves = suite;
    return true;
  } catch (erreur) {
    contexte.repondreRefus(erreur, null);
    return false;
  }
}

async function retirerCopieApresRetrait(contexte) {
  const { prim } = contexte;
  let copieDeSauvegardeRetiree = false;
  let copieDeSauvegardeEnErreur = false;
  try {
    copieDeSauvegardeRetiree = await retirerCopieResiduelle(prim);
  } catch (erreur) {
    copieDeSauvegardeEnErreur = true;
    contexte.repondreRefus(erreur, null);
  }
  return { copieDeSauvegardeRetiree, copieDeSauvegardeEnErreur };
}

async function verifierCodeGarde(support, message, versionMinimale) {
  const ouverte = await ouvrirParLeCode({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    code: String(message?.code ?? ""),
    versionMinimale,
    sansEmplacement: () =>
      refus(CODES_REFUS_COQUILLE.typeInconnu, "Aucun code de récupération dans cette enveloppe."),
  });
  ouverte.dek.fill(0);
  return ouverte;
}

/**
 * Exécute le retrait de tous les codes de récupération sauf celui que `message.code` ouvre.
 */
export async function executerRetraitDesCodes(contexte, message, correlation) {
  const { interne } = contexte;
  if (interne.etat !== ETATS_DU_VOLUME.ouvert || interne.kek === null) {
    throw refus(CODES_REFUS_COQUILLE.volumeVerrouille);
  }
  const support = contexte.support();
  const versionMinimale = Number.isInteger(interne.version) ? interne.version : null;
  const ouverte = await verifierCodeGarde(support, message, versionMinimale);
  exigerCompatibiliteDeSession(interne, ouverte.identifiantEmplacement);

  const avant = await inventorierEnveloppe({ support, identifiantVolume: IDENTIFIANT_DU_COFFRE });
  try {
    await revoquerCodesSauf({
      support,
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      kek: ouverte.kek,
      versionMinimale,
    });
  } catch (erreur) {
    contexte.oublierLeMoyenRetenu();
    throw erreur;
  }

  // À partir d'ici, la nouvelle version est DURABLE sur le support : aucune suite ne doit la cacher.
  contexte.oublierLeMoyenRetenu();
  const preuveInscrite = await inscrirePreuveApresRetrait(contexte, ouverte.identifiantEmplacement);
  const copie = await retirerCopieApresRetrait(contexte);
  const apres = await inventorierEnveloppe({ support, identifiantVolume: IDENTIFIANT_DU_COFFRE });
  const bilan = bilanDeRevocation({ avant, apres });
  interne.version = bilan.versionEnveloppe;
  const feuille = await feuilleConstatee(interne.eprouves ?? [], () => Promise.resolve(apres));

  return contexte.repondre(TYPES_PRIVILEGIES.retirerAutresCodesReponse, correlation, {
    ...bilan,
    ...copie,
    preuveInscrite,
    feuilleEprouvee: feuille.eprouvee,
    etat: interne.etat,
    barrieres: interne.barrieres,
  });
}
