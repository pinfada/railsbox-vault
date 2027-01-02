// L'AVIS d'une adresse applicative qui ne répond pas (#640) : jamais un cadre vide sans message.
//
// Le cadre est MASQUÉ, ni retiré ni déplacé : une réponse tardive le rend tel quel. Aucun démarrage
// n'est offert vers un cadre masqué ; celui qui court déjà garde sa progression.

import { cadreInjoignable } from "/src/coquille/accueil-de-la-mise-a-jour.mjs";
import { MESSAGES, lireLigneDEtat } from "/src/coquille/parcours.mjs";

/**
 * @param {{ noeud: (id: string) => HTMLElement | null, dire: (id: string, texte: string) => void,
 *           recharger: () => void }} page
 * @returns {(rapport: object) => string | null} rend l'avis et le cadre, puis l'événement du cycle à
 *   montrer ; `null` sous un cadre masqué : une application qu'on ne voit pas n'est pas « démarrée »
 */
export function monterLAvisDuCadre({ noeud, dire, recharger }) {
  noeud("recharger-la-page").addEventListener("click", recharger);
  return (rapport) => {
    const injoignable = cadreInjoignable(rapport);
    noeud("cadre-injoignable").hidden = !injoignable;
    noeud("cadre-applicatif").hidden = injoignable;
    dire("cadre-injoignable-texte", injoignable ? MESSAGES.cadreInjoignable : "");
    if (!injoignable) return lireLigneDEtat(noeud("cycle-etat").textContent)?.evenement ?? null;
    // Dite avant le constat, la réussite du démarrage ne reste pas au-dessus d'un cadre masqué.
    const reussite = noeud("parcours-reussite").textContent;
    if (reussite.includes(MESSAGES.applicationDemarree)) dire("parcours-reussite", "");
    return null;
  };
}
