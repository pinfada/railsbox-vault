// La BARRE DU COFFRE (ADR 0043, R1-bis, amendement du 30/11/2026) : les gestes sont
// placés dans le panneau, puis rendus à leur place d'origine. Ce sont les mêmes boutons ;
// le cadre applicatif ne bouge jamais, car le déplacer le rechargerait.

/**
 * @param {{ doc: Document, noeud: (id: string) => HTMLElement | null }} hote
 * @returns {(dansLaBarre: boolean) => void} `placerLesGestes`
 */
export function creerLaBarreDuCoffre({ doc, noeud }) {
  const GESTES_DE_LA_BARRE = [
    "sauvegarder-le-coffre",
    "verrouiller-le-coffre",
    "parcours-continuer",
  ];
  const placesDOrigine = new Map();
  function placerLesGestes(dansLaBarre) {
    const barre = noeud("gestes-de-la-barre");
    if (!barre) return;
    const panneau = noeud("gestes-du-panneau") ?? barre;
    for (const id of GESTES_DE_LA_BARRE) {
      const bouton = noeud(id);
      // Application démarrée : les actions restent accessibles dans le panneau.
      // Application arrêtée : à sa place d'origine, dans son étape.
      const cible = dansLaBarre ? panneau : null;
      if (cible && bouton.parentElement !== cible) {
        if (!placesDOrigine.has(id)) {
          const repere = doc.createComment(id);
          bouton.before(repere);
          placesDOrigine.set(id, repere);
        }
        cible.append(bouton);
      } else if (!cible && placesDOrigine.has(id)) {
        placesDOrigine.get(id).replaceWith(bouton);
        placesDOrigine.delete(id);
      }
      const repere = placesDOrigine.get(id);
      const horsEtape =
        id === "parcours-continuer" && repere?.parentElement?.closest("[hidden]") != null;
      bouton.toggleAttribute("data-hors-etape", horsEtape);
    }
    const cadre = noeud("cadre-applicatif");
    if (dansLaBarre) cadre.tabIndex = -1;
    const evitement = noeud("lien-d-evitement");
    if (!evitement) return;
    evitement.setAttribute("href", dansLaBarre ? "#cadre-applicatif" : "#parcours-titre");
    evitement.textContent = dansLaBarre ? "Aller à l'application" : "Aller au parcours";
  }
  return placerLesGestes;
}
