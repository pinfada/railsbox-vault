// UNE SAUVEGARDE DEMANDÉE SANS CODE VÉRIFIÉ (#609) : la personne reçoit son code, le ressaisit, puis la
// sauvegarde qu'elle avait demandée se fait.
//
// Ce module ne décide pas si le code est vérifié : le Worker de confiance refuse, et ce refus arrive
// ici. La demande appartient à l'ONGLET où la personne a cliqué : `sessionStorage` la garde pendant le
// rechargement du verrouillage, et aucun autre onglet ne la lit. Dupliquer un onglet COPIE ce stockage :
// un verrou du navigateur, au nom de la demande, désigne le seul onglet qui la fera. Falsifiée, elle ne
// fait que recliquer sur « Sauvegarder mon coffre », que le Worker juge de nouveau.
//
// Quand la demande ne peut pas être gardée, ou qu'un autre onglet la tient, rien n'est promis : l'écran
// dit de cliquer après la vérification, et l'ouverture par le code mène au bouton.

import { SUITES_DE_LA_SAUVEGARDE as SUITES } from "/src/coquille/sauvegarde-sans-code.mjs";

/** L'étape « Sauvegarder votre coffre » : celle où la sauvegarde retenue se fait. */
const ETAPE_DE_LA_SAUVEGARDE = 6;
const CLE = "sauvegarde-demandee";
/** Au rechargement, le document précédent rend son verrou en mourant ; un onglet copié le garde. */
const ATTENTE_DU_VERROU_MS = 2_000;

/** La demande de cet onglet. Un stockage refusé se lit comme « rien n'est gardé ». */
function memoireDeLOnglet(vue) {
  const essayer = (faire) => {
    try {
      return faire(vue.sessionStorage);
    } catch {
      return null;
    }
  };
  return {
    lire: () => essayer((stockage) => stockage.getItem(CLE)),
    garder: (demande) =>
      essayer((stockage) => {
        stockage.setItem(CLE, demande);
        return stockage.getItem(CLE) === demande;
      }) === true,
    effacer: () => essayer((stockage) => stockage.removeItem(CLE)),
  };
}

/**
 * @param {{ doc: Document, noeud: (id: string) => HTMLElement | null, etat: object,
 *           allerA: (etape: number) => void, rendre: (options?: object) => void,
 *           revocation: object, vueComplete: boolean }} page
 */
export function creerLaSauvegardeApresLeCode({
  doc,
  noeud,
  etat,
  allerA,
  rendre,
  revocation,
  vueComplete,
}) {
  const vue = doc.defaultView;
  const memoire = memoireDeLOnglet(vue);
  /** Le code vient d'être vérifié : la sauvegarde part dès que son bouton est offert. */
  let aReprendre = false;
  let rendreLeVerrou = () => {};
  /** Change à chaque demande et à chaque abandon : une réponse tardive du verrou ne vaut plus rien. */
  let tour = 0;
  etat.suiteDeLaSauvegarde = null;

  /** Le clic à refaire n'est pas une promesse : il suit le rechargement dans l'historique de l'onglet. */
  const noterLeClicARefaire = (aRefaire) => {
    const historique = vue?.history;
    if (!historique || (historique.state?.sauvegardeARefaire === true) === aRefaire) return;
    historique.replaceState({ ...historique.state, sauvegardeARefaire: aRefaire }, "");
  };

  function oublier() {
    tour += 1;
    aReprendre = false;
    etat.suiteDeLaSauvegarde = null;
    memoire.effacer();
    noterLeClicARefaire(false);
    rendreLeVerrou();
  }

  function laisserLeClicALaPersonne() {
    oublier();
    etat.suiteDeLaSauvegarde = SUITES.manuelle;
    noterLeClicARefaire(true);
  }

  /** Cet onglet est-il celui qui fera la demande ? Il tient alors le verrou jusqu'à l'avoir faite. */
  async function prendreLeVerrou(demande, options = {}) {
    const monTour = tour;
    const verrous = vue?.navigator?.locks;
    const tenu =
      typeof verrous?.request === "function" &&
      (await new Promise((resoudre) => {
        const tenir = (verrou) =>
          new Promise((rendu) => {
            if (verrou === null || monTour !== tour) return rendu();
            rendreLeVerrou = rendu;
            resoudre(true);
          });
        verrous
          .request(`${CLE}:${demande}`, options, tenir)
          .then(() => resoudre(false))
          .catch(() => resoudre(false));
      }));
    if (monTour !== tour) return;
    if (tenu) etat.suiteDeLaSauvegarde = SUITES.automatique;
    else laisserLeClicALaPersonne();
    rendre({ deplacerLeFocus: false });
  }

  const demandeGardee = vueComplete ? null : memoire.lire();
  if (demandeGardee !== null) {
    // Seul un rechargement attend : il reprend sa propre demande. Une copie ne patiente pas derrière.
    const recharge = vue.performance.getEntriesByType("navigation")[0]?.type === "reload";
    void prendreLeVerrou(
      demandeGardee,
      recharge ? { signal: vue.AbortSignal.timeout(ATTENTE_DU_VERROU_MS) } : { ifAvailable: true },
    );
  } else if (!vueComplete && vue?.history?.state?.sauvegardeARefaire === true) {
    etat.suiteDeLaSauvegarde = SUITES.manuelle;
  }

  return Object.freeze({
    /**
     * Retient la demande et mène aux écrans du code. Rend `false` quand la page doit dire le refus :
     * la vue complète montre déjà tous les gestes, et un constat qui ne dit pas « non vérifié »
     * n'aurait aucun écran du code à montrer.
     */
    demander() {
      if (vueComplete || revocation.lireLeConstat()?.feuilleEprouvee !== false) return false;
      oublier();
      const demande = vue.crypto.randomUUID();
      if (memoire.garder(demande)) void prendreLeVerrou(demande);
      else laisserLeClicALaPersonne();
      etat.codeDemande = true;
      allerA(3);
      if (doc.documentElement.dataset.travailPret === "true") noeud("menu-du-coffre").open = true;
      return true;
    },

    /** La personne renonce en revenant à son application : la demande ne revient jamais. */
    oublier,

    /**
     * Une ouverture vient d'aboutir. Rend « suite » quand l'écran de la sauvegarde prend la main,
     * « abandonnee » quand une ouverture sans le code y renonce — la page le DIT —, sinon `null`.
     *
     * @param {boolean} codeVerifie
     */
    surOuverture(codeVerifie) {
      const suite = etat.suiteDeLaSauvegarde;
      if (suite === null && memoire.lire() === null) return null;
      if (!codeVerifie) {
        if (etat.nouveauCodeDemande) return null;
        oublier();
        return "abandonnee";
      }
      if (suite === SUITES.automatique) aReprendre = true;
      else oublier();
      allerA(ETAPE_DE_LA_SAUVEGARDE);
      return "suite";
    },

    /** Fait la sauvegarde retenue, UNE fois, quand l'inventaire est relu et le bouton rouvert. */
    reprendre() {
      if (!aReprendre || etat.ecran !== "sauvegarder" || revocation.lireLeConstat() === null)
        return;
      oublier();
      noeud("sauvegarder-le-coffre").click();
    },
  });
}
