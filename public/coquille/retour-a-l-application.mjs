// APRÈS UN GESTE DU COFFRE, L'APPLICATION REVIENT (#610, ADR 0040) : sauvegarder, rouvrir ou restaurer
// ramène à l'étape 4, et « Démarrer l'application » est joué pour la personne.
//
// Ce module ne décide pas si l'application PEUT démarrer : le Worker tranche, à chaque démarrage. Il
// s'abstient quand l'écran attend un choix (mise à jour proposée), dit un refus, ou n'offre pas le
// geste (Firefox). Une demande vaut UN démarrage : un échec n'en relance aucun, et un clic de la
// personne avant le départ l'annule.

import { ISSUES_DU_DEPHASAGE as ISSUES } from "/src/coquille/dephasage.mjs";
import { ECRANS_DE_L_APPLICATION } from "/src/coquille/parcours.mjs";

/**
 * @param {{ noeud: (id: string) => HTMLElement | null, etat: object,
 *           lireJson: (id: string) => object, reussir: (texte: string) => void }} page
 */
export function creerLeRetourALApplication({ noeud, etat, lireJson, reussir }) {
  const bouton = noeud("demarrer-application");
  let attendu = null;
  /** Ce que le geste a réussi : redit avec l'issue du démarrage, qui sinon l'effacerait. */
  let acquis = "";

  function tenter() {
    if (attendu === null || !ECRANS_DE_L_APPLICATION.includes(etat.ecran)) return;
    const issue = lireJson("coquille-rapport").dephasage?.issue;
    // Le constat du Worker suit l'ouverture : l'attendre, pour ne pas choisir à la place de la personne.
    if (issue === undefined || bouton.disabled) return;
    const { sauvegarde, tournait, texte } = attendu;
    attendu = null;
    // Sauvegardée, l'application est installée, même si le constat de l'ouverture l'ignorait encore.
    const possible = issue === ISSUES.ouvrir || (sauvegarde && issue === ISSUES.installer);
    if (bouton.hidden || !(possible || tournait)) return;
    bouton.click();
    acquis = texte;
    reussir(texte);
    // La sauvegarde faite et son lien se lisent dans le panneau du coffre, à côté de l'application.
    if (sauvegarde) noeud("menu-du-coffre").open = true;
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
    /** @param {{ texte: string, sauvegarde?: boolean, tournait?: boolean }} geste le geste réussi */
    demander({ texte, sauvegarde = false, tournait = false }) {
      if (globalThis.document?.documentElement.dataset.vue === "complete") return;
      attendu = { texte, sauvegarde, tournait };
    },
    tenter,
    /** Rend une fois ce que le geste avait réussi, au moment où le démarrage conclut. */
    prendreLAcquis() {
      const texte = acquis;
      acquis = "";
      return texte;
    },
  });
}
