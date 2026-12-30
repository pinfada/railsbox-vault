// La BARRE DU COFFRE du parcours (ADR 0043, R1-bis puis #370), extraite de `parcours-de-la-page.mjs`
// (#265) quand ce fichier a atteint le plafond de taille.

/**
 * La BARRE DU COFFRE compacte (ADR 0043, #370) : quand l'application tourne, la barre ne garde que
 * le nom du coffre, l'état et le menu « Coffre » ; « Sauvegarder », « Verrouiller » et « Continuer »
 * sont DÉPLACÉS en tête du panneau du coffre (`#gestes-du-panneau`), à toutes les largeurs, puis
 * rendus à leur place d'origine quand l'application s'arrête. Ce sont les mêmes boutons, mêmes
 * identifiants ; seul le cadre de l'application est intouchable (le déplacer le rechargerait). Un
 * geste dont le bloc d'étape est caché reste caché dans le panneau (`data-hors-etape`), sauf
 * Sauvegarder et Verrouiller, toujours offerts tant que l'application tourne.
 */
/**
 * @param {{ doc: Document, noeud: (id: string) => HTMLElement | null }} hote
 * @returns {(dansLaBarre: boolean) => void} `placerLesGestes`
 */
export function creerLaBarreDuCoffre({ doc, noeud }) {
  const GESTES_DU_PANNEAU = [
    "sauvegarder-le-coffre",
    "verrouiller-le-coffre",
    "parcours-continuer",
  ];
  const panneau = noeud("gestes-du-panneau");
  const menu = noeud("menu-du-coffre");
  const lien = menu?.querySelector("a");
  if (
    panneau &&
    menu &&
    lien &&
    globalThis.PerformanceObserver?.supportedEntryTypes?.includes("element")
  ) {
    let ouvert = false;
    let peint = null;
    function offrirLesGestes() {
      peint?.disconnect();
      peint = null;
      panneau.style.removeProperty("pointer-events");
      panneau.style.removeProperty("opacity");
    }
    function synchroniserLOuverture() {
      if (menu.open === ouvert) return;
      ouvert = menu.open;
      if (!ouvert) return offrirLesGestes();
      // Le compositeur peut encore livrer le clic au cadre que le DOM vient de rétrécir.
      // La première présentation du libellé du panneau signale que cette ouverture a été
      // peinte (#457). Le texte reste le même et les gestes restent accessibles au clavier.
      panneau.style.pointerEvents = "none";
      panneau.style.opacity = "0";
      const libelle = doc.createElement("span");
      libelle.textContent = lien.textContent;
      libelle.setAttribute("elementtiming", "panneau-du-coffre");
      const observation = new PerformanceObserver((liste) => {
        if (peint !== observation) return;
        if (
          liste.getEntries().some((entree) => entree.element === libelle && entree.renderTime > 0)
        ) {
          offrirLesGestes();
        }
      });
      peint = observation;
      observation.observe({ type: "element" });
      lien.replaceChildren(libelle);
    }
    panneau.addEventListener("focusin", () => panneau.style.removeProperty("opacity"));
    synchroniserLOuverture();
    new MutationObserver(synchroniserLOuverture).observe(menu, { attributeFilter: ["open"] });
  }
  const placesDOrigine = new Map();
  function placerLesGestes(dansLaBarre) {
    if (!panneau) return;
    for (const id of GESTES_DU_PANNEAU) {
      const bouton = noeud(id);
      if (!bouton) continue;
      // Application démarrée : tous les gestes en tête du panneau, à toutes les largeurs (#370).
      // Application arrêtée : à leur place d'origine, dans leur étape.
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
    if (dansLaBarre && cadre) cadre.tabIndex = -1;
    const evitement = noeud("lien-d-evitement");
    if (!evitement) return;
    evitement.setAttribute("href", dansLaBarre ? "#cadre-applicatif" : "#parcours-titre");
    evitement.textContent = dansLaBarre ? "Aller à l'application" : "Aller au parcours";
  }
  return placerLesGestes;
}
