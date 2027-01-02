// APRÈS UN GESTE DU COFFRE, L'APPLICATION REVIENT (#610, ADR 0040) : sauvegarder, rouvrir ou restaurer
// ramène à l'étape 4, et « Démarrer l'application » est joué pour la personne.
//
// Ce module ne décide pas si l'application PEUT démarrer : le Worker tranche, à chaque démarrage. Il
// s'abstient quand l'écran attend un choix (mise à jour proposée), dit un refus, ou n'offre pas le
// geste (Firefox). Une demande vaut UN démarrage : un échec n'en relance aucun, et un clic de la
// personne avant le départ l'annule.

import { ISSUES_DU_DEPHASAGE as ISSUES } from "/src/coquille/dephasage.mjs";
import { ECRANS_DE_L_APPLICATION, MESSAGES } from "/src/coquille/parcours.mjs";
import { COURTIER } from "./presence-du-courtier.mjs";

const DELAI_DE_L_ANNONCE_MS = 100;

/**
 * Pendant un retour, le focus ne bouge que si son contrôle a disparu : il va au titre de l'écran, ou à
 * « Coffre » quand le panneau se ferme et que le titre n'est plus montré.
 */
export function garderLeFocus({ doc, noeud, etat, travailPret }) {
  const actif = doc.activeElement;
  const titre = noeud("parcours-titre");
  const seVoit = actif !== doc.body && actif.checkVisibility({ visibilityProperty: true });
  if (!seVoit || (travailPret && actif === titre)) {
    (travailPret ? noeud("menu-du-coffre").querySelector("summary") : titre).focus();
  }
  if (travailPret) etat.retourEnCours = false;
}

/**
 * @param {{ noeud: (id: string) => HTMLElement | null, etat: object,
 *           lireJson: (id: string) => object, reussir: (texte: string) => void }} page
 */
export function creerLeRetourALApplication({ noeud, etat, lireJson, reussir }) {
  const bouton = noeud("demarrer-application");
  let attendu = null;
  /** Ce que le geste a réussi : redit avec l'issue du démarrage, qui sinon l'effacerait. */
  let acquis = "";
  let annonceEnAttente;

  /** Dit, au-dessus de l'application, ce que le panneau fermé cacherait ; vide, l'annonce se retire. */
  function annoncer(texte) {
    clearTimeout(annonceEnAttente);
    noeud("annonce-du-geste-texte").textContent = texte;
  }
  noeud("fermer-l-annonce").addEventListener("click", () => annoncer(""));

  function tenter() {
    if (attendu === null || !ECRANS_DE_L_APPLICATION.includes(etat.ecran)) return;
    const { dephasage, courtier } = lireJson("coquille-rapport");
    // Sans le cadre, l'application démarrerait pour rien (#640). La demande attend une réponse tardive.
    if (courtier === COURTIER.attendu || courtier === COURTIER.injoignable) return;
    const issue = dephasage?.issue;
    // Le constat du Worker suit l'ouverture : l'attendre, pour ne pas choisir à la place de la personne.
    if (issue === undefined || bouton.disabled) return;
    const { sauvegarde, tournait, texte, annonce } = attendu;
    attendu = null;
    etat.retourEnCours = false;
    // Sauvegardée, l'application est installée, même si le constat de l'ouverture l'ignorait encore.
    const possible = issue === ISSUES.ouvrir || (sauvegarde && issue === ISSUES.installer);
    if (bouton.hidden || !(possible || tournait)) return;
    etat.retourEnCours = true;
    bouton.click();
    acquis = texte;
    // « Redémarre » n'est dit qu'ici, une fois le démarrage parti.
    reussir(sauvegarde ? texte + MESSAGES.redemarrerApresSauvegarde : texte);
    // La région vient d'apparaître avec son écran : son texte n'est lu que s'il arrive après elle.
    annonceEnAttente = setTimeout(annoncer, DELAI_DE_L_ANNONCE_MS, annonce);
    // L'application se voit sans geste : le panneau se ferme.
    noeud("menu-du-coffre").open = false;
  }

  new MutationObserver(tenter).observe(bouton, { attributeFilter: ["disabled", "hidden"] });
  globalThis.document?.addEventListener(
    "click",
    ({ isTrusted, target }) => {
      if (!isTrusted || !target.closest?.("button")) return;
      attendu = null;
      etat.retourEnCours = false;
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
      etat.retourEnCours = true;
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
