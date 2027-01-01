// UNE SAUVEGARDE DEMANDÉE SANS CODE VÉRIFIÉ (#609) mène aux écrans du code, puis ramène à « Sauvegarder
// votre coffre », où la personne clique. Rien ne part sans ce clic.
//
// L'onglet ne retient que l'ÉCRAN où revenir, dans son historique, qui survit au rechargement du
// verrouillage. Perdu, copié ou falsifié, ce repère montre un autre écran, et rien de plus.

const REPERE = "retourALaSauvegarde";
const ETAPE_DE_LA_SAUVEGARDE = 6;

export const retourALaSauvegarde = () => globalThis.history?.state?.[REPERE] === true;

/**
 * @param {{ noeud: (id: string) => HTMLElement | null, etat: object,
 *           allerA: (etape: number) => void, revocation: object }} page
 */
export function creerLeRetourALaSauvegarde({ noeud, etat, allerA, revocation }) {
  const retenir = (attendu) => history.replaceState({ ...history.state, [REPERE]: attendu }, "");

  // Le repère tombe quand la personne sauvegarde, ou y renonce en revenant à son application.
  for (const id of ["sauvegarder-le-coffre", "parcours-retour-application"]) {
    noeud(id)?.addEventListener("click", () => retenir(false));
  }

  return Object.freeze({
    /** Mène au code. `false` : la page dit le refus (vue complète, ou aucun écran du code à montrer). */
    menerAuCode() {
      const { vue, travailPret } = document.documentElement.dataset;
      if (vue === "complete" || revocation.lireLeConstat()?.feuilleEprouvee !== false) return false;
      retenir(true);
      etat.codeDemande = true;
      allerA(3);
      if (travailPret === "true") noeud("menu-du-coffre").open = true;
      return true;
    },

    /** Le coffre est ouvert et son code vérifié : revient à la sauvegarde si elle attend. */
    revenir() {
      if (!retourALaSauvegarde()) return false;
      allerA(ETAPE_DE_LA_SAUVEGARDE);
      return true;
    },
  });
}
