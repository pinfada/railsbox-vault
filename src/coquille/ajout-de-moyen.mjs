// REDONNER UNE PHRASE OU UNE PASSKEY À UN COFFRE OUVERT (#245, ADR 0020 et 0028).
//
// Après une révocation d'urgence ou une restauration, le coffre ne s'ouvre plus que par son code de
// récupération. Ce module porte les gardes pures du Worker (`exigerRequeteDAjout`,
// `exigerMoyenAbsent`) et le contrôleur de page (`monterLAjoutDeMoyen`) qui expose « Choisir une
// nouvelle phrase » et « Ajouter une passkey » sur un coffre ouvert, sans changer le format.
//
// Il vit dans `src/coquille/` — et non dans `public/` — pour être muté et éprouvé sous Node, comme
// le reste de la frontière.

import { TEXTE_EN_COURS, annonceDAttente, moteurProbable } from "./attente-annoncee.mjs";
import { versionANoter } from "./feuille-de-recuperation.mjs";
import { conduiteDeRefus } from "./interface-de-deverrouillage.mjs";
import { modifierEtAttendre } from "./modification-d-enveloppe.mjs";
import { exigerKekDeLaPage, moyenParNom } from "./moyens-de-deverrouillage.mjs";
import {
  CODE_PHRASE_FAIBLE,
  CONSEIL_DE_CHOIX_DE_PHRASE,
  LONGUEUR_MINIMALE_PHRASE,
  evaluerPhrase,
} from "./politique-de-phrase.mjs";
import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { parametresDePhrase } from "../vm/derivation/derivateur-phrase.mjs";
import { parametresRefuses } from "../vm/derivation/derivation-errors.mjs";
import { decoderParametresPublics } from "../vm/derivation/parametres-publics.mjs";
import { IDENTIFIANT_EMPLACEMENT_OCTETS, TYPES_KEK } from "../vm/enveloppe/identite-enveloppe.mjs";
import { hexEnOctets } from "../vm/format-chiffre/octets.mjs";

const IDENTIFIANT_EMPLACEMENT_RE = new RegExp(`^[0-9a-f]{${IDENTIFIANT_EMPLACEMENT_OCTETS * 2}}$`);

const TEXTE_PAS_ENCORE_LU =
  "Votre coffre n'a pas fini d'être lu : patientez un instant, puis recommencez.";

/** @param {string} code @param {string} message */
function refus(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * VALIDE la demande d'ajout côté Worker de confiance :
 *  - seul un moyen dérivé par la page (`phrase` ou `webauthn-prf`) s'ajoute par ce geste ;
 *  - la KEK est une `CryptoKey` non extractible ;
 *  - l'identifiant d'emplacement a la forme canonique (16 hexadécimaux minuscules) ;
 *  - les paramètres publics sont décodés STRICTEMENT, et pour `phrase` contrôlés entre le plancher
 *    RFC 9106 et le plafond (aucun emplacement affaibli ne peut entrer dans `.cles`).
 *
 * @param {{ moyen?: unknown, kek?: unknown, parametresHex?: unknown,
 *           identifiantEmplacement?: unknown }} message
 */
export function exigerRequeteDAjout(message) {
  const moyen = moyenParNom(message?.moyen);
  if (moyen === null || moyen.derivePar !== "page") {
    throw refus(
      CODES_REFUS_COQUILLE.typeInconnu,
      "Seule une phrase ou une passkey peut être ajoutée par ce geste.",
    );
  }
  const kekNouvelle = exigerKekDeLaPage(message?.kek);
  const identifiantEmplacement = String(message?.identifiantEmplacement ?? "");
  if (!IDENTIFIANT_EMPLACEMENT_RE.test(identifiantEmplacement)) {
    throw refus(
      CODES_REFUS_COQUILLE.messageMalforme,
      "Identifiant d'emplacement invalide pour l'ajout d'un moyen.",
    );
  }
  const brut = message?.parametresHex;
  if (
    typeof brut !== "string" ||
    brut.length === 0 ||
    brut.length % 2 !== 0 ||
    !/^[0-9a-f]+$/.test(brut)
  ) {
    throw parametresRefuses(
      "Les paramètres publics du moyen à ajouter doivent être un hexadécimal non vide.",
    );
  }
  const parametres = hexEnOctets(brut);
  const valeurs = decoderParametresPublics(moyen.typeKek, parametres);
  if (moyen.typeKek === TYPES_KEK.phrase) parametresDePhrase(valeurs);
  return Object.freeze({ moyen, kekNouvelle, identifiantEmplacement, parametres });
}

/**
 * REFUSE d'ajouter un second emplacement de même type quotidien (`phrase` ou `webauthn-prf`).
 *
 * La page dérive sur le PREMIER emplacement du type choisi : en poser un second brûlerait une place
 * sur huit pour une clé que le déverrouillage n'atteindrait jamais (même classe que #214).
 *
 * @param {{ emplacements: { typeKek: number }[] }} inventaire
 * @param {number} typeKek
 */
export function exigerMoyenAbsent(inventaire, typeKek) {
  const dejaLa = (inventaire?.emplacements ?? []).some(
    (emplacement) => emplacement.typeKek === typeKek,
  );
  if (dejaLa) {
    throw refus(
      CODES_REFUS_COQUILLE.etapeHorsOrdre,
      "Ce coffre porte déjà un emplacement de ce type : aucun doublon n'est écrit.",
    );
  }
}

/** Phrase de diagnostic technique après un ajout réussi. */
export function messageDAjoutDeMoyen({ moyen, versionEnveloppe }) {
  const libelle = moyen === "webauthn-prf" ? "passkey" : "phrase";
  return `Moyen d'ouverture ajouté (${libelle}, version d'enveloppe ${versionEnveloppe}).`;
}

/**
 * MONTE les deux gestes d'ajout (« Choisir une nouvelle phrase » et « Ajouter une passkey ») sur un
 * coffre ouvert. Toute écriture d'enveloppe passe par `portes.modifier` (C2-3), afin d'annuler une
 * confirmation de révocation ouverte et de relire l'inventaire dès l'issue.
 *
 * @param {{ racine: ParentNode, demander: Function, deriverNouvellePhrase: Function,
 *           deriverNouvellePasskey: Function, portes: object, agent?: string }} appel
 */
export function monterLAjoutDeMoyen({
  racine,
  demander,
  deriverNouvellePhrase,
  deriverNouvellePasskey,
  portes,
  agent = "",
}) {
  const noeuds = poignees(racine);
  const moteur = moteurProbable(agent);
  const contexte = {
    noeuds,
    moteur,
    demander,
    deriverNouvellePhrase,
    deriverNouvellePasskey,
    portes,
  };
  noeuds.phrase.addEventListener("input", () => relireNouvellePhrase(contexte));
  noeuds.ajouterPhrase.addEventListener("click", () => ajouterLaPhrase(contexte));
  noeuds.ajouterPasskey.addEventListener("click", () => ajouterLaPasskey(contexte));
  relireNouvellePhrase(contexte);
  return Object.freeze({ relire: () => relireNouvellePhrase(contexte) });
}

function dire(noeud, texte) {
  noeud.textContent = texte;
}

function relireNouvellePhrase({ noeuds }) {
  noeuds.phrase.required = true;
  noeuds.phrase.minLength = LONGUEUR_MINIMALE_PHRASE;
  noeuds.phrase.autocomplete = "new-password";
  const verdict = evaluerPhrase(noeuds.phrase.value);
  dire(noeuds.phraseConseil, verdict.constat);
  dire(noeuds.phraseAide, CONSEIL_DE_CHOIX_DE_PHRASE);
  return verdict;
}

function peindre() {
  return new Promise((rendre) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => rendre());
    else setTimeout(rendre, 0);
  });
}

async function ajouterLaPhrase(contexte) {
  const { noeuds } = contexte;
  const donnees = contexte.portes.lirePublic();
  if (donnees === null) return dire(noeuds.refus, TEXTE_PAS_ENCORE_LU);
  if (donnees.refus !== null) return dire(noeuds.refus, conduiteDeRefus(donnees.refus.code));
  const verdict = relireNouvellePhrase(contexte);
  if (!verdict.admise) {
    return dire(noeuds.refus, conduiteDeRefus(CODE_PHRASE_FAIBLE, verdict.message));
  }
  const phrase = noeuds.phrase.value;
  // Le champ est vidé AVANT la dérivation : la phrase ne reste pas dans le DOM (ADR 0029, limite 1).
  noeuds.phrase.value = "";
  relireNouvellePhrase(contexte);
  dire(noeuds.refus, "");
  const annonce = annonceDAttente({ moyen: "phrase", moteur: contexte.moteur });
  dire(noeuds.attente, `${annonce.texte}\n${TEXTE_EN_COURS}`);
  dire(noeuds.etatAjout, "ajout:en-cours");
  await peindre();
  const lance = modifierEtAttendre(contexte.portes.modifier, async () => {
    const derive = await contexte.deriverNouvellePhrase({ phrase });
    return contexte.demander("ajouterMoyen", { moyen: "phrase", ...derive });
  });
  if (!lance.accepte) {
    dire(noeuds.attente, "");
    dire(noeuds.etatAjout, "ajout:au-repos");
    return;
  }
  const { rendu, erreur } = await lance.issue;
  dire(noeuds.attente, "");
  if (erreur !== null) return montrerLeRefus(noeuds, erreur);
  publierReussite(noeuds, rendu);
}

async function ajouterLaPasskey(contexte) {
  const { noeuds } = contexte;
  const donnees = contexte.portes.lirePublic();
  if (donnees === null) return dire(noeuds.refus, TEXTE_PAS_ENCORE_LU);
  if (donnees.refus !== null) return dire(noeuds.refus, conduiteDeRefus(donnees.refus.code));
  dire(noeuds.refus, "");
  dire(noeuds.etatAjout, "ajout:en-cours");
  const lance = modifierEtAttendre(contexte.portes.modifier, async () => {
    const derive = await contexte.deriverNouvellePasskey();
    return contexte.demander("ajouterMoyen", { moyen: "webauthn-prf", ...derive });
  });
  if (!lance.accepte) {
    dire(noeuds.etatAjout, "ajout:au-repos");
    return;
  }
  const { rendu, erreur } = await lance.issue;
  if (erreur !== null) return montrerLeRefus(noeuds, erreur);
  publierReussite(noeuds, rendu);
}

function montrerLeRefus(noeuds, erreur) {
  const code = erreur?.code ?? null;
  dire(noeuds.etatAjout, code === null ? "ajout:refuse" : `ajout:refuse:${code}`);
  dire(noeuds.refus, conduiteDeRefus(code, erreur?.message));
}

function publierReussite(noeuds, rendu) {
  const geste = rendu.moyen === "webauthn-prf" ? "Passkey ajoutée" : "Nouvelle phrase enregistrée";
  dire(noeuds.etat, messageDAjoutDeMoyen(rendu));
  dire(noeuds.versionANoter, versionANoter({ version: rendu.versionEnveloppe, geste }));
  dire(noeuds.etatAjout, `ajout:ajoute:${rendu.moyen}:${rendu.versionEnveloppe}`);
}

function poignees(racine) {
  const trouver = (identifiant) => {
    const noeud = racine.querySelector(`#${identifiant}`);
    if (noeud === null) {
      throw new Error(`L'ajout de moyen exige le nœud « ${identifiant} ».`);
    }
    return noeud;
  };
  return {
    phrase: trouver("saisie-nouvelle-phrase"),
    phraseConseil: trouver("nouvelle-phrase-conseil"),
    phraseAide: trouver("nouvelle-phrase-aide"),
    ajouterPhrase: trouver("ajouter-phrase"),
    ajouterPasskey: trouver("ajouter-passkey"),
    attente: trouver("deverrouillage-attente"),
    refus: trouver("deverrouillage-refus"),
    etat: trouver("deverrouillage-etat"),
    versionANoter: trouver("version-a-noter"),
    etatAjout: trouver("ajout-moyen-etat"),
  };
}
