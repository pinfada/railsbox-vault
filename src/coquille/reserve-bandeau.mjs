// Le BANDEAU de la copie hors connexion (#299, ADR 0048 §§ 8, 10 et 11) : ce que la personne lit de la
// réserve, et le geste « Retirer la copie hors connexion ».
//
// Il est monté par JavaScript, sans toucher à `public/index.html` : la coquille du dépôt vivant (sans
// réserve) n'en porte aucun. La région est `role="alert"` : une révocation connue APRÈS l'ouverture de la
// session est ANNONCÉE de façon visible, sans interrompre la session.
//
// Le texte d'un état dit ce qui a été OBSERVÉ, jamais plus (`reserve-fraicheur.mjs`).

import { messageDeRefus } from "./refus-de-coquille.mjs";

export const TEXTE_DU_GESTE_DE_RETRAIT = "Retirer la copie hors connexion";
export const TEXTE_PREPARATION = "Préparation hors connexion, une seule fois…";
/** Pourquoi le geste n'a RIEN retiré (#561). Jamais « effacez les données du site » : le coffre y est. */
export const TEXTES_DU_RETRAIT_SANS_EFFET = Object.freeze({
  "autres-fenetres":
    "D'autres fenêtres du coffre sont ouvertes. Rien n'a été supprimé. Fermez-les, puis appuyez de nouveau sur ce bouton.",
  impossible:
    "La copie hors connexion n'a pas pu être retirée. Rien n'a été supprimé. Fermez toutes les fenêtres du coffre, rouvrez-le, puis réessayez.",
});

/**
 * @param {{ document: any, surRetrait: () => unknown }} o `surRetrait` rend `true` (ou sa promesse)
 *   quand la copie est partie : la page va se recharger, et le geste reste fermé jusque-là.
 */
export function monterLeBandeau({ document, surRetrait }) {
  const section = document.createElement("section");
  section.id = "reserve-bandeau";
  section.setAttribute("aria-label", "Copie hors connexion");
  const etat = document.createElement("p");
  etat.id = "reserve-etat";
  etat.setAttribute("role", "alert");
  const refus = document.createElement("p");
  refus.id = "reserve-refus";
  refus.setAttribute("role", "alert");
  const retirer = document.createElement("button");
  retirer.id = "retirer-la-copie";
  retirer.type = "button";
  retirer.textContent = TEXTE_DU_GESTE_DE_RETRAIT;
  const retrait = document.createElement("p");
  retrait.id = "reserve-retrait";
  retrait.setAttribute("role", "alert");
  let gesteEnCours = false;
  retirer.addEventListener("click", async () => {
    // Un second appui pendant le geste, ou pendant le rechargement qui le suit, trouverait l'inscription déjà
    // partie et annoncerait un échec à tort.
    if (gesteEnCours) return;
    gesteEnCours = true;
    retrait.textContent = "";
    let copiePartie = false;
    try {
      copiePartie = (await surRetrait()) === true;
    } finally {
      gesteEnCours = copiePartie;
    }
  });
  section.append(etat, refus, retirer, retrait);
  document.body.prepend(section);
  return {
    /** @param {{ id: string, texte: string }} nouvelEtat */
    afficher(nouvelEtat) {
      const nominal = nouvelEtat.id === "version-verifiee";
      etat.textContent = nominal ? "" : nouvelEtat.texte;
      etat.hidden = nominal;
      etat.dataset.etat = nouvelEtat.id;
    },
    afficherLaPreparation() {
      etat.textContent = TEXTE_PREPARATION;
      etat.hidden = false;
      etat.dataset.etat = "preparation";
    },
    /** Le refus du portail, en langage humain ; la cause reste au relevé, jamais à l'écran. */
    afficherLeRefus(code) {
      refus.textContent = messageDeRefus(code);
      refus.dataset.code = code;
    },
    /** @param {"autres-fenetres" | "impossible"} motif le geste de retrait n'a rien fait, et pourquoi. */
    direLeRetraitSansEffet(motif) {
      retrait.textContent = TEXTES_DU_RETRAIT_SANS_EFFET[motif];
    },
  };
}
