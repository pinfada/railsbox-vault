// Le COURTIER répond-il ? (#640) Ce module le constate ; il n'octroie rien et n'ouvre aucun port.
//
// Sans réseau, le navigateur met SA page d'erreur dans le cadre, et Chromium annonce ce chargement comme
// un succès. `navigator.onLine` ne dit rien de cette adresse-ci. Le seul signe sûr est l'octroi du port :
// le document du courtier s'est annoncé, et la frontière l'a admis.

/** Ce que le relevé publie sous `courtier` ; `null` tant qu'aucun cadre n'existe. */
export const COURTIER = Object.freeze({
  attendu: "attendu",
  present: "present",
  injoignable: "injoignable",
});

/**
 * Après le chargement du cadre. Le document s'annonce PENDANT son chargement : la réponse est déjà en
 * route. Trois secondes laissent passer l'aller-retour qui vide la session, sur une machine chargée.
 */
export const DELAI_APRES_CHARGEMENT_MS = 3_000;

/**
 * Sans aucun chargement : adresse muette, ou Firefox, qui n'annonce pas sa page d'erreur. Un réseau lent
 * (2 s d'aller-retour, 400 kbit/s) demande une vingtaine de secondes pour les 160 Ko du courtier. Le
 * verdict reste révisable : une réponse tardive rend l'application.
 */
export const DELAI_SANS_CHARGEMENT_MS = 30_000;

/** @param {{ rapport: object, publier: () => void }} releve */
export function creerLaVeilleDuCourtier({ rapport, publier }) {
  let echeance = null;
  /** Une page qui n'est pas le courtier a fini de charger dans le cadre. */
  let enErreur = false;

  function desarmer() {
    if (echeance !== null) clearTimeout(echeance);
    echeance = null;
  }

  function dire(courtier) {
    desarmer();
    rapport.courtier = courtier;
    publier();
  }

  function attendre(delaiMs, charge) {
    desarmer();
    echeance = setTimeout(() => {
      enErreur = charge;
      dire(COURTIER.injoignable);
    }, delaiMs);
  }

  return {
    /** Le cadre vient d'être créé. */
    commencer() {
      rapport.courtier = COURTIER.attendu;
      attendre(DELAI_SANS_CHARGEMENT_MS, false);
    },
    /** Le cadre a fini de charger, quoi qu'il contienne. */
    chargee() {
      if (rapport.courtier === COURTIER.attendu) attendre(DELAI_APRES_CHARGEMENT_MS, true);
      else if (rapport.courtier === COURTIER.injoignable) enErreur = true;
    },
    /** Le port est octroyé : le courtier est là. */
    repondue() {
      dire(COURTIER.present);
    },
    /**
     * Un SECOND document est arrivé dans le cadre : la frontière ne le sert pas. S'il remplace une page
     * d'erreur, l'application ne s'affichera pas sans recharger la page, et l'avis reste.
     */
    remplacee() {
      if (enErreur || rapport.courtier !== COURTIER.present) dire(COURTIER.injoignable);
    },
    /** Un tiers a retiré le cadre : rien ne s'affichera sans recharger la page. */
    perdue() {
      dire(COURTIER.injoignable);
    },
    /** Le cadre est retiré par la coquille : plus rien à attendre. */
    cesser() {
      desarmer();
      rapport.courtier = null;
    },
  };
}
