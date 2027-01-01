// Ce que l'application PRÉCÉDENTE a laissé sur l'adresse applicative, et quand l'effacer (#603, ADR 0068).
//
// Toutes les applications s'affichent depuis une seule adresse. Un coffre neuf y trouverait donc le
// `localStorage`, les bases et les caches du précédent. Avant de créer le cadre, la coquille demande
// quelle application va démarrer, la compare au REPÈRE qu'elle garde de son côté, et vide au besoin.
//
// ## Le repère
//
// Une seule valeur, dans le `localStorage` de la COQUILLE, hors de portée des applications. Trois états :
//
//  - l'identité de l'application dont le stockage est en place ;
//  - « à vider » : un coffre vient d'être créé ou restauré, ou un vidage a commencé et n'a pas abouti ;
//  - absent : cette version de la coquille n'a encore rien préparé dans ce navigateur.
//
// L'absence se lit avec un second fait, l'application DÉJÀ INSTALLÉE dans le coffre. Installée, c'est un
// coffre d'avant le repère : ce stockage est le sien, il est gardé. Sinon, rien ne dit de qui il est : on vide.
//
// ## La propriété tenue
//
// Aucun cadre n'est créé sans que le stockage soit celui de l'application qui démarre, ou relu vide. Le
// volume est tenu pendant tout le geste : aucun autre onglet n'ouvre l'application en même temps.

import { CODES_REFUS_COQUILLE, messageDeRefus } from "./refus-de-coquille.mjs";

export const CLE_DU_REPERE = "railsbox-vault.stockage-applicatif";
const A_VIDER = "a-vider";
const PREFIXE_D_IDENTITE = "application:";

export const CONDUITES_DU_STOCKAGE = Object.freeze({
  /** La même application : rien n'est effacé. */
  garder: "garder",
  /** Un coffre d'avant le repère, déjà servi : rien n'est effacé, le repère est posé. */
  adopter: "adopter",
  vider: "vider",
});

/** @param {Pick<Storage, "getItem" | "setItem" | "removeItem">} stockage */
export function repereDuStockage(stockage) {
  return Object.freeze({
    lire() {
      const brut = stockage.getItem(CLE_DU_REPERE);
      if (brut === null) return { absent: true, identite: null };
      const identite = brut.startsWith(PREFIXE_D_IDENTITE)
        ? brut.slice(PREFIXE_D_IDENTITE.length)
        : null;
      return { absent: false, identite };
    },
    exigerLeVidage: () => stockage.setItem(CLE_DU_REPERE, A_VIDER),
    /**
     * Exige un vidage avant une écriture qui peut encore être refusée, et rend de quoi revenir en arrière.
     * La valeur est UNIQUE : si un autre onglet a écrit depuis, son repère n'est pas effacé.
     */
    exigerAvantDEcrire() {
      const avant = stockage.getItem(CLE_DU_REPERE);
      const posee = `${A_VIDER}:${crypto.randomUUID()}`;
      stockage.setItem(CLE_DU_REPERE, posee);
      return () => {
        if (stockage.getItem(CLE_DU_REPERE) !== posee) return;
        if (avant === null) stockage.removeItem(CLE_DU_REPERE);
        else stockage.setItem(CLE_DU_REPERE, avant);
      };
    },
    retenir: (identite) => stockage.setItem(CLE_DU_REPERE, `${PREFIXE_D_IDENTITE}${identite}`),
  });
}

/**
 * @param {{ repere: { absent: boolean, identite: string | null }, identite: string, installee: boolean }} faits
 */
export function conduiteDuStockage({ repere, identite, installee }) {
  if (repere.absent) {
    return installee ? CONDUITES_DU_STOCKAGE.adopter : CONDUITES_DU_STOCKAGE.vider;
  }
  return repere.identite === identite ? CONDUITES_DU_STOCKAGE.garder : CONDUITES_DU_STOCKAGE.vider;
}

/**
 * Les refus d'une restauration qui disent qu'un coffre EST LÀ, ou que rien n'a été entrepris. Le Worker les
 * rend avant sa première écriture (`public/portabilite-du-worker.mjs`). Tout autre échec laisse « à vider ».
 */
const REFUS_SANS_ECRITURE = Object.freeze(
  new Set([
    CODES_REFUS_COQUILLE.emplacementOccupe,
    CODES_REFUS_COQUILLE.coffreAnterieur,
    CODES_REFUS_COQUILLE.disqueDUnAutreCoffre,
    CODES_REFUS_COQUILLE.coffreServiSansManifeste,
    CODES_REFUS_COQUILLE.enveloppeManquante,
    CODES_REFUS_COQUILLE.gesteEnCours,
    CODES_REFUS_COQUILLE.messageMalforme,
  ]),
);

/**
 * Un coffre NEUF — créé ou restauré — exige toujours un vidage, quelle que soit son application.
 *
 * Le repère est posé AVANT que le Worker ne reçoive la demande : un onglet fermé entre l'écriture du coffre
 * et la réponse laisserait sinon un coffre entier, sans que rien n'exige le vidage. Il est rendu si la
 * demande n'a rien fait naître.
 *
 * @param {{ demander: Function, repere: ReturnType<typeof repereDuStockage>, coffreAbsent?: () => boolean }} liaison
 */
export function enMarquantLesCoffresNeufs({ demander, repere, coffreAbsent = () => false }) {
  return async (type, corps) => {
    const ouverture = type === "deverrouiller";
    const naissance = type === "restaurer" || (ouverture && coffreAbsent());
    const rendre = naissance ? repere.exigerAvantDEcrire() : () => {};
    let rendu;
    try {
      rendu = await demander(type, corps);
    } catch (erreur) {
      if (type === "restaurer" && REFUS_SANS_ECRITURE.has(erreur?.code)) rendre();
      throw erreur;
    }
    if (type === "restaurer" || rendu?.coffreCree === true) repere.exigerLeVidage();
    else rendre();
    return rendu;
  };
}

function refusDuStockage() {
  const code = CODES_REFUS_COQUILLE.stockageApplicatifNonVide;
  return Object.assign(new Error(messageDeRefus(code)), { code });
}

/**
 * PRÉPARE le stockage de l'application qui va démarrer, puis crée le cadre. Rend l'identité préparée, que
 * le Worker de confiance compare à celle qu'il démarre ; `null` quand aucune application n'est désignée :
 * le cadre n'est pas créé, et le Worker refuse lui-même, avec son motif.
 *
 * @param {{ demanderLApplication: () => Promise<{ identite: string | null, installee: boolean } | undefined>,
 *           repere: ReturnType<typeof repereDuStockage>, vider: () => Promise<{ vide: boolean }>,
 *           encadrer: () => void, retirerLeCadre?: () => void, noter?: (conduite: string) => void }} liaison
 */
export function creerLaPreparationDuStockage({
  demanderLApplication,
  repere,
  vider,
  encadrer,
  retirerLeCadre = () => {},
  noter = () => {},
}) {
  return async () => {
    const application = await demanderLApplication();
    const identite = application?.identite ?? null;
    if (identite === null) return null;
    const conduite = conduiteDuStockage({
      repere: repere.lire(),
      identite,
      installee: application.installee === true,
    });
    if (conduite === CONDUITES_DU_STOCKAGE.vider) {
      // Dit AVANT d'effacer : un onglet fermé au milieu laisse « à vider », jamais une identité fausse.
      repere.exigerLeVidage();
      // Un cadre déjà là — demandé par l'adresse, ou laissé par un essai refusé — tient un courtier, et la
      // page de vidage ne serait jamais atteinte.
      retirerLeCadre();
      const rendu = await vider();
      if (rendu?.vide !== true) throw refusDuStockage();
    }
    repere.retenir(identite);
    noter(conduite);
    encadrer();
    return identite;
  };
}
