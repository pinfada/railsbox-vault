// UNE SAUVEGARDE DEMANDÉE SANS CODE VÉRIFIÉ (#609) : la personne reçoit son code, le ressaisit, puis la
// sauvegarde qu'elle avait demandée se fait.
//
// Ce module ne décide pas si le code est vérifié : le Worker de confiance refuse, et ce refus arrive
// ici. Il RETIENT la demande dans la progression, parce que le verrouillage qui éprouve la feuille
// recharge la page. La demande n'est qu'un indice : falsifiée, elle ne fait que recliquer sur
// « Sauvegarder mon coffre », que le Worker juge de nouveau.

/** L'étape « Sauvegarder votre coffre » : celle où la sauvegarde retenue se fait. */
const ETAPE_DE_LA_SAUVEGARDE = 6;

/**
 * @param {{ doc: Document, noeud: (id: string) => HTMLElement | null, etat: object,
 *           pas: (evenement: string, valeur?: unknown) => void, allerA: (etape: number) => void,
 *           revocation: object, vueComplete: boolean }} page
 */
export function creerLaSauvegardeApresLeCode({
  doc,
  noeud,
  etat,
  pas,
  allerA,
  revocation,
  vueComplete,
}) {
  /** Le code vient d'être vérifié : la sauvegarde part dès que son bouton est offert. */
  let aReprendre = false;

  const retenir = (demandee) => {
    if (etat.progression.sauvegardeDemandee !== demandee) pas("sauvegarde-demandee", demandee);
  };

  return Object.freeze({
    /**
     * Retient la demande et mène aux écrans du code. Rend `false` quand la page doit dire le refus :
     * la vue complète montre déjà tous les gestes, et un constat qui ne dit pas « non vérifié »
     * n'aurait aucun écran du code à montrer.
     */
    demander() {
      if (vueComplete || revocation.lireLeConstat()?.feuilleEprouvee !== false) return false;
      retenir(true);
      etat.codeDemande = true;
      allerA(3);
      if (doc.documentElement.dataset.travailPret === "true") noeud("menu-du-coffre").open = true;
      return true;
    },

    /** La personne renonce : elle revient à son application, ou ouvre par un autre moyen. */
    oublier: () => retenir(false),

    /**
     * Une ouverture vient d'aboutir. Rend `true` si la sauvegarde retenue prend la suite ; ouvrir
     * autrement que par le code y renonce, sauf pour afficher un nouveau code.
     *
     * @param {boolean} parLeCode
     */
    surOuverture(parLeCode) {
      if (!etat.progression.sauvegardeDemandee) return false;
      if (!parLeCode) {
        if (!etat.nouveauCodeDemande) retenir(false);
        return false;
      }
      aReprendre = true;
      allerA(ETAPE_DE_LA_SAUVEGARDE);
      return true;
    },

    /** Fait la sauvegarde retenue, UNE fois, quand l'inventaire est relu et le bouton rouvert. */
    reprendre() {
      if (!aReprendre || etat.ecran !== "sauvegarder" || revocation.lireLeConstat() === null)
        return;
      aReprendre = false;
      retenir(false);
      noeud("sauvegarder-le-coffre").click();
    },
  });
}
