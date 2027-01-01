// APRÈS UN GESTE DU COFFRE, L'APPLICATION REVIENT (#610, ADR 0040) : sauvegarder, rouvrir ou restaurer
// ramène à l'étape 4, et « Démarrer l'application » est joué pour la personne.
//
// Ce module ne décide pas si l'application PEUT démarrer : le Worker tranche, à chaque démarrage. Il
// s'abstient quand l'écran attend un choix (mise à jour proposée), dit un refus, ou n'offre pas le
// geste (Firefox). Une demande vaut UN démarrage : un échec n'en relance aucun, et un clic de la
// personne avant le départ l'annule.

import { ISSUES_DU_DEPHASAGE as ISSUES } from "/src/coquille/dephasage.mjs";
import { ECRANS_DE_L_APPLICATION, MESSAGES } from "/src/coquille/parcours.mjs";

/**
 * @param {{ noeud: (id: string) => HTMLElement | null, etat: object,
 *           lireJson: (id: string) => object, reussir: (texte: string) => void }} page
 */
export function creerLeRetourALApplication({ noeud, etat, lireJson, reussir }) {
  const bouton = noeud("demarrer-application");
  let attendu = null;
  /** Ce que le geste a réussi : redit avec l'issue du démarrage, qui sinon l'effacerait. */
  let acquis = "";

  /** Dit, au-dessus de l'application, ce que le panneau fermé cacherait ; vide, l'annonce se retire. */
  function annoncer(texte) {
    noeud("annonce-du-geste-texte").textContent = texte;
    noeud("annonce-du-geste").hidden = texte === "";
  }
  noeud("fermer-l-annonce").addEventListener("click", () => annoncer(""));

  function tenter() {
    if (attendu === null || !ECRANS_DE_L_APPLICATION.includes(etat.ecran)) return;
    const issue = lireJson("coquille-rapport").dephasage?.issue;
    // Le constat du Worker suit l'ouverture : l'attendre, pour ne pas choisir à la place de la personne.
    if (issue === undefined || bouton.disabled) return;
    const { sauvegarde, tournait, texte, annonce } = attendu;
    attendu = null;
    // Sauvegardée, l'application est installée, même si le constat de l'ouverture l'ignorait encore.
    const possible = issue === ISSUES.ouvrir || (sauvegarde && issue === ISSUES.installer);
    if (bouton.hidden || !(possible || tournait)) return;
    bouton.click();
    acquis = texte;
    // « Redémarre » n'est dit qu'ici, une fois le démarrage parti.
    reussir(sauvegarde ? texte + MESSAGES.redemarrerApresSauvegarde : texte);
    annoncer(annonce);
    // L'application se voit sans geste : le panneau se ferme, et le focus n'y reste pas.
    noeud("menu-du-coffre").open = false;
    noeud("parcours-titre").focus();
  }

  new MutationObserver(tenter).observe(bouton, { attributeFilter: ["disabled", "hidden"] });
  globalThis.document?.addEventListener(
    "click",
    ({ isTrusted, target }) => {
      if (isTrusted && target.closest?.("button")) attendu = null;
    },
    { capture: true },
  );

  return Object.freeze({
    /**
     * @param {{ texte: string, annonce?: string, sauvegarde?: boolean, tournait?: boolean }} geste le
     *   geste réussi ; `annonce` : ce qui doit se lire menu fermé, au-dessus de l'application
     */
    demander({ texte, annonce = "", sauvegarde = false, tournait = false }) {
      if (globalThis.document?.documentElement.dataset.vue === "complete") return;
      attendu = { texte, annonce, sauvegarde, tournait };
    },
    tenter,
    /** Le démarrage a échoué : le panneau redevient la page, où la réussite est redite. */
    retirerLAnnonce: () => annoncer(""),
    /** Rend une fois ce que le geste avait réussi, au moment où le démarrage conclut. */
    prendreLAcquis() {
      const texte = acquis;
      acquis = "";
      return texte;
    },
  });
}
