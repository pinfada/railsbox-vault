// Les OBSERVATEURS du parcours guidé, côté page (#193, ADR 0040) — scindés de
// `parcours-de-la-page.mjs` quand il a atteint 745 lignes (#250, #251, #252).
//
// Ce module ne décide rien non plus : il LIT ce que les modules de branchement publient — lignes
// d'état, relevés, refus — et en tire la réussite ou la conduite qu'une personne lit, la progression
// d'un démarrage, et le pas de la visite qu'une ouverture fait franchir. Il ne touche ni aux blocs
// montrés, ni au focus : c'est `rendre`, reçu de la page, qui le fait après chaque observation.

import * as accueil from "/src/coquille/accueil-de-la-mise-a-jour.mjs";
import {
  conduiteDUnRefusSansCode,
  conduiteDUnRefusSansCodeConnu,
  conduiteHumaine,
} from "/src/coquille/conduites-du-parcours.mjs";
import { texteDeLaVersionRefusee } from "/src/coquille/bandeau-de-version-refusee.mjs";
import {
  conduiteApplicationEtrangere,
  conduiteDuDemarrageEchoue,
} from "/src/coquille/cause-du-demarrage.mjs";
import {
  COFFRE,
  ECRANS_DE_L_APPLICATION,
  MESSAGES,
  SOUS_ETATS_DU_CODE,
  codeEnFinDeTexte,
  etapeApres,
  etapeExercee,
  lireLigneDEtat,
  progressionDuDemarrage,
  refusDeRelaisAAnnoncer,
} from "/src/coquille/parcours.mjs";
import { CODES_REFUS_COQUILLE } from "/src/coquille/refus-de-coquille.mjs";
import { creerLeRetourALApplication } from "./retour-a-l-application.mjs";
import { creerLeRetourALaSauvegarde } from "./sauvegarde-apres-le-code.mjs";

/** Les lignes d'un démarrage refusé, dont la conduite se lit dans la réponse publiée (#250). */
const DEMARRAGES_REFUSES = Object.freeze([
  "sans-application",
  "demarrage-refuse",
  "reprise-refusee",
]);

/** Cadence de la progression annoncée pendant un démarrage : assez rare pour un lecteur d'écran. */
const ANNONCE_DE_PROGRESSION_MS = 10_000;

/** Cadence à laquelle la page regarde si la phase d'un démarrage a changé (contre-recette de #249). */
const SONDE_DE_LA_PHASE_MS = 1_000;

/**
 * BRANCHE les observateurs sur les relevés publiés. Chaque relevé qui change peut changer l'écran :
 * l'observateur réagit, puis la page REND.
 *
 * @param {{ noeud: (id: string) => HTMLElement | null, etat: object,
 *           dire: (id: string, texte: string) => void, lireJson: (id: string) => object,
 *           pas: (evenement: string, valeur?: unknown) => void,
 *           allerA: (etape: number | null) => void, rendre: () => void,
 *           noterLaPremiereReponse: () => void }} page
 */
export function brancherLesObservateurs({
  noeud,
  etat,
  dire,
  lireJson,
  pas,
  allerA,
  rendre,
  revocation,
  noterLaPremiereReponse,
}) {
  const sauvegarde = creerLeRetourALaSauvegarde({ noeud, etat, allerA, revocation });
  const retour = creerLeRetourALApplication({ noeud, etat, lireJson, reussir });

  function conduiteDuRefus(code, rapport) {
    if (code === CODES_REFUS_COQUILLE.applicationEtrangere) {
      const id = rapport?.dephasage?.coffre?.id ?? rapport?.application?.dephasage?.coffre?.id;
      return conduiteApplicationEtrangere(id);
    }
    return conduiteHumaine(code);
  }

  function refuser(code, rapport = null) {
    // Le CODE seul, jamais la valeur refusée : la console aide qui cherche, elle ne garde rien (#266 m11).
    console.warn(`[RailsBox Vault] refus : ${code ?? "sans code"}`);
    dire("parcours-reussite", "");
    dire("parcours-refus", conduiteDuRefus(code, rapport));
  }

  function refuserSansCode(texte) {
    dire("parcours-reussite", "");
    dire("parcours-refus", texte);
  }

  function reussir(texte) {
    dire("parcours-refus", "");
    dire("parcours-reussite", texte);
    // La réussite survit à l'écran qu'elle ouvre, pas au suivant (#266 m6) : voir `rendre`.
    etat.changementsDepuisLaReussite = 0;
  }

  /**
   * L'ouverture est DITE une fois par document, quand l'état a lu le constat de la feuille : avant, la
   * page ne sait pas ce que l'ouverture prouve (lecture en cours), et elle n'avance pas.
   */
  function surOuverture() {
    const constat = revocation.lireLeConstat();
    if (etat.ouvertureDite || etat.coffre !== COFFRE.ouvert || constat === null) return;
    etat.ouvertureDite = true;
    const depuis = etat.ecranDuGeste ?? etat.ecran;
    if (depuis === "choisir") pas("coffre-cree");
    // Ce que l'ouverture PROUVE de la feuille, c'est le Worker qui l'a constaté, et l'état l'a lu.
    const eprouvee = constat.feuilleEprouvee === true;
    const texte =
      eprouvee && depuis === "code-verifier" ? MESSAGES.feuilleEprouvee : MESSAGES.coffreOuvert;
    if (!(eprouvee && sauvegarde.revenir()) && (!etat.nouveauCodeDemande || eprouvee)) {
      const cible = etapeApres(depuis, "ouverture", etat.pointeur);
      const annonce = texte === MESSAGES.feuilleEprouvee ? texte : "";
      revenirALApplication(depuis, cible, { texte, annonce });
    }
    dire("parcours-attente", "");
    reussir(texte);
  }

  /** Le geste a réussi : la visite retient l'étape jouée, et la personne retrouve son application. */
  function revenirALApplication(depuis, cible, geste) {
    const exercee = etapeExercee(depuis, etat.pointeur);
    if (exercee !== null) pas("etape", exercee);
    allerA(cible);
    if (etat.pointeur === 4) retour.demander(geste);
  }

  function surLigneDuCycle() {
    const ligne = lireLigneDEtat(noeud("cycle-etat").textContent);
    if (ligne === null) return;
    if (ligne.evenement !== "demarrage-en-cours") arreterLaProgression();
    if (ligne.evenement !== "application-demarree") etat.referenceDesRefus = null;
    if (ligne.evenement === "demarrage-en-cours") return demarrerLaProgression();
    if (ligne.evenement === "application-demarree") {
      etat.applicationArretee = false;
      const rapport = lireJson("coquille-rapport");
      etat.referenceDesRefus = { ...(rapport.refusDeRequete ?? {}) };
      return reussir(`${retour.prendreLAcquis()} ${accueil.texteDeDemarrage(rapport)}`.trim());
    }
    // Un démarrage — ou une reprise — refusé : la réponse PUBLIÉE dit laquelle, signature comprise
    // (#250). « Aucune application » n'est lu que d'une origine qui n'en sert aucune.
    if (DEMARRAGES_REFUSES.includes(ligne.evenement)) {
      dire("parcours-attente", "");
      const rapport = lireJson("coquille-rapport");
      const application = rapport.application;
      const code = accueil.codeDuDemarrageRefuse(application, ligne.code ?? null);
      refuser(code, rapport);
      // Une application qui n'a pas répondu dit sa CAUSE, en clair, après la conduite (#351).
      if (code === CODES_REFUS_COQUILLE.applicationEnEchec) {
        dire("parcours-refus", conduiteDuDemarrageEchoue(application?.motif));
      }
      // Le démarrage a échoué, pas le geste d'avant : une sauvegarde faite reste dite (#610).
      const acquis = retour.prendreLAcquis();
      retour.retirerLAnnonce();
      if (acquis !== "") dire("parcours-reussite", acquis);
      return undefined;
    }
    if (ligne.evenement === "verrouillage-en-cours") {
      return dire("parcours-attente", MESSAGES.verrouillageEnCours);
    }
    if (ligne.evenement === "reprise-en-cours") {
      return dire("parcours-attente", MESSAGES.repriseEnCours);
    }
    if (ligne.evenement.endsWith("-refuse") || ligne.evenement.endsWith("-refusee")) {
      dire("parcours-attente", "");
      return refuser(ligne.code ?? CODES_REFUS_COQUILLE.gesteRompu, lireJson("coquille-rapport"));
    }
  }

  function surLigneDePortabilite() {
    const ligne = lireLigneDEtat(noeud("portabilite-etat").textContent);
    if (ligne === null || ligne.evenement === "au-repos") return;
    if (ligne.evenement === "sauvegarde-en-cours") {
      const cycle = lireLigneDEtat(noeud("cycle-etat").textContent)?.evenement;
      etat.etaitDemarree = cycle === "application-demarree" && !etat.applicationArretee;
      // Code non vérifié : le Worker refuse AVANT d'arrêter l'application, qui reste affichée (#609).
      if (revocation.lireLeConstat()?.feuilleEprouvee === false) return;
      etat.applicationArretee = true;
      etat.referenceDesRefus = null;
      return dire("parcours-attente", MESSAGES.sauvegardeEnCours);
    }
    if (ligne.evenement.endsWith("-en-cours")) {
      return dire("parcours-attente", MESSAGES.restaurationEnCours);
    }
    dire("parcours-attente", "");
    // Sans code vérifié, la sauvegarde n'est pas refusée à la personne : elle mène au code (#609).
    if (ligne.code === CODES_REFUS_COQUILLE.sauvegardeSansCode && sauvegarde.menerAuCode()) return;
    if (ligne.evenement.endsWith("-refusee")) return refuser(ligne.code);
    if (ligne.evenement === "sauvegarde-prete") {
      etat.applicationArretee = true;
      const ecrite = lireJson("coquille-rapport").portabilite?.sauvegarde?.taille ?? null;
      const tournait = etat.etaitDemarree === true;
      const texte = accueil.texteDeSauvegardePrete(false, ecrite);
      const annonce = MESSAGES.sauvegardeFaite;
      revenirALApplication(etat.ecran, 4, { texte, annonce, sauvegarde: true, tournait });
      reussir(accueil.texteDeSauvegardePrete(tournait, ecrite));
      // Un refus qui TIENT reste affiché après la sauvegarde (Q7) : elle ne l'a pas levé.
      const rapport = lireJson("coquille-rapport");
      const tient = accueil.refusQuiTient(rapport);
      return tient === null ? undefined : dire("parcours-refus", conduiteDuRefus(tient, rapport));
    }
    if (ligne.evenement === "restauree") {
      pas("restauree");
      allerA(etapeApres("restaurer", "restauree", etat.pointeur));
      return reussir(MESSAGES.restauree);
    }
    if (ligne.evenement === "revoque") {
      // L'indice est écrit par `noter`, à l'acquit : pas ici (C2-4). Cette ligne n'est que DITE.
      const acquit = lireJson("coquille-rapport").portabilite?.revocation ?? {};
      const retires = acquit.nombreRetires ?? 0;
      return reussir(
        retires === 0
          ? MESSAGES.revoqueSansRien
          : MESSAGES.revoque(retires, acquit.versionEnveloppe ?? "?"),
      );
    }
  }

  function surLigneDeRetraitDesCodes() {
    const ligne = lireLigneDEtat(noeud("retrait-codes-etat").textContent);
    if (ligne === null || ligne.evenement === "au-repos" || ligne.evenement === "en-cours") return;
    if (ligne.evenement === "refuse") return refuser(ligne.code);
    if (ligne.evenement === "fait") {
      const acquit = lireJson("coquille-rapport").portabilite?.retraitDesCodes ?? {};
      const retires = acquit.nombreRetires ?? 0;
      const version = acquit.versionEnveloppe ?? "?";
      return reussir(
        retires === 0
          ? MESSAGES.codesRetiresSansRien(version)
          : MESSAGES.codesRetires(retires, version),
      );
    }
  }

  function surLigneDAjoutDeMoyen() {
    const ligne = lireLigneDEtat(noeud("ajout-moyen-etat")?.textContent);
    if (ligne === null || ligne.evenement !== "ajoute") return;
    const [moyen, version] = String(ligne.detail ?? "").split(":");
    reussir(
      moyen === "webauthn-prf"
        ? MESSAGES.passkeyAjoutee(version ?? "?")
        : MESSAGES.phraseAjoutee(version ?? "?"),
    );
  }

  function surRefusDeDeverrouillage() {
    const texte = noeud("deverrouillage-refus").textContent.trim();
    if (texte === "") return;
    dire("parcours-attente", "");
    const code = codeEnFinDeTexte(texte);
    if (code !== null) return refuser(code);
    // Un refus sans code n'arrive JAMAIS brut dans l'alerte : il reste sous « détails techniques ».
    refuserSansCode(conduiteDUnRefusSansCode(texte));
  }

  function surRefusDePortabiliteSansCode() {
    const texte = noeud("portabilite-refus").textContent.trim();
    if (texte === "" || codeEnFinDeTexte(texte) !== null) return;
    const connue = conduiteDUnRefusSansCodeConnu(texte);
    if (connue !== null) return refuserSansCode(connue);
    // Un refus de geste écrit aussi sa LIGNE d'état, qui porte le code : c'est elle qui l'a dit.
    const ligne = lireLigneDEtat(noeud("portabilite-etat").textContent);
    if (ligne?.evenement.endsWith("-refusee") !== true)
      refuserSansCode(conduiteDUnRefusSansCode(texte));
  }

  function surEtatDeLaCoquille() {
    const ligne = lireLigneDEtat(noeud("coquille-etat").textContent);
    if (ligne === null) return;
    const verrouillage = lireLigneDEtat(noeud("cycle-etat").textContent);
    if (ligne.evenement === "worker-mort" && verrouillage?.evenement !== "verrouillage-en-cours") {
      return refuser(CODES_REFUS_COQUILLE.workerMort);
    }
    if (ligne.evenement === "indisponible" || ligne.evenement === "capacite-manquante") {
      return refuser(CODES_REFUS_COQUILLE.capaciteManquante);
    }
    if (ligne.evenement === "erreur") refuser(ligne.code ?? CODES_REFUS_COQUILLE.gesteRompu);
  }

  function surRapport() {
    const rapport = lireJson("coquille-rapport");
    dire("version-refusee", texteDeLaVersionRefusee(rapport)); // tant que le refus tient (#563)
    if (rapport.relais?.premiereReussite === true) noterLaPremiereReponse();
    if (!ECRANS_DE_L_APPLICATION.includes(etat.ecran)) return;
    const nouveaux = refusDeRelaisAAnnoncer({
      comptes: rapport.refusDeRequete ?? {},
      reference: etat.referenceDesRefus,
    });
    if (nouveaux.length === 0) return;
    etat.referenceDesRefus = { ...(rapport.refusDeRequete ?? {}) };
    refuser(nouveaux[0]);
  }

  function surFeuille() {
    const code = noeud("feuille-code").textContent.trim();
    if (code === "" || etat.sousEtatDuCode !== SOUS_ETATS_DU_CODE.annonce) return;
    etat.sousEtatDuCode = SOUS_ETATS_DU_CODE.feuille;
    etat.nouveauCodeDemande = false;
    const version = /\d+/.exec(noeud("feuille-version").textContent)?.[0] ?? null;
    pas("code-rendu", version === null ? null : Number(version));
    dire("parcours-consigne-feuille", MESSAGES.consigneDeLaFeuille(version ?? "?"));
  }

  // --- La PROGRESSION d'un démarrage : du temps écoulé et des signes de vie réels ---------------------

  function demarrerLaProgression() {
    if (etat.demarrage !== null) return;
    noeud("parcours-attente").style.minHeight = "";
    const recus = () => lireJson("coquille-rapport").mesures?.battements?.recus ?? 0;
    const depart = { instant: performance.now(), battements: recus() };
    const dite = { phase: undefined, a: 0 };
    const annoncer = () => {
      const rapport = lireJson("coquille-rapport");
      // Un CHANGEMENT de phase se dit tout de suite ; sinon, toutes les dix secondes (contre-recette, 1).
      const phase = rapport.mesures?.battements?.phase ?? null;
      if (phase === dite.phase && performance.now() - dite.a < ANNONCE_DE_PROGRESSION_MS) return;
      Object.assign(dite, { phase, a: performance.now() });
      const ecouleMs = performance.now() - depart.instant;
      // UNE durée par chemin, et la PHASE du dernier battement (recette QA de la PR #249, Q2).
      const chemin = accueil.progressionDuChemin({
        chemin: accueil.cheminDuDemarrage(rapport),
        secondes: Math.max(0, Math.round(ecouleMs / 1000)),
        phase,
      });
      const signesDeVie = recus() - depart.battements;
      // L'estimation suit celle de l'écran : la visite finie, un démarrage est un démarrage suivant.
      const premier = etat.progression?.visiteTerminee !== true;
      dire(
        "parcours-attente",
        chemin ?? progressionDuDemarrage({ ecouleMs, signesDeVie, premier, phase }),
      );
    };
    noeud("parcours-progression").hidden = false;
    annoncer();
    etat.demarrage = setInterval(annoncer, SONDE_DE_LA_PHASE_MS);
  }

  /**
   * La ligne d'attente GARDE la place qu'elle occupait, jusqu'au prochain geste de la personne (#251).
   *
   * Mesuré le 20/09/2026 (`tools/reproduire-le-premier-clic.mjs`) : à l'instant où l'application
   * s'affiche, la ligne de progression se vide, et tout ce qui la suit — `#cycle`, qui porte
   * « Verrouiller mon coffre » — remonte. Une main déjà visée clique alors à côté, sans aucun signe.
   * La place est donc retenue tant que personne n'a agi, puis rendue au premier geste REÇU : le clic
   * est livré d'abord, la page se referme ensuite, et rien ne bouge sous un doigt.
   */
  function retenirLaPlaceDeLAttente() {
    const ligne = noeud("parcours-attente");
    if (ligne === null) return;
    const hauteur = ligne.getBoundingClientRect().height;
    if (hauteur === 0) return;
    ligne.style.minHeight = `${hauteur}px`;
    const rendre = () => {
      ligne.style.minHeight = "";
    };
    for (const type of ["click", "keydown"]) {
      ligne.ownerDocument.addEventListener(type, rendre, { once: true });
    }
  }

  function arreterLaProgression() {
    if (etat.demarrage === null) return;
    clearInterval(etat.demarrage);
    etat.demarrage = null;
    retenirLaPlaceDeLAttente();
    noeud("parcours-progression").hidden = true;
    dire("parcours-attente", "");
  }

  // --- Les observateurs : chaque relevé publié peut changer l'écran ---------------------------------

  function observer(id, reagir) {
    const cible = noeud(id);
    if (cible === null) return;
    new MutationObserver(() => {
      reagir();
      rendre();
      surOuverture();
      rendre();
      retour.tenter();
    }).observe(cible, { childList: true, characterData: true, subtree: true });
  }

  // Chaque changement de l'état de la révocation peut changer l'écran : le magasin prévient, hors transition.
  revocation.abonner(() => {
    rendre();
    surOuverture();
    rendre();
    retour.tenter();
  });

  observer("deverrouillage-moyens", () => {});
  observer("deverrouillage-releve", () => {});
  observer("deverrouillage-refus", surRefusDeDeverrouillage);
  observer("deverrouillage-attente", () => {
    if (noeud("deverrouillage-attente").textContent.trim() !== "") {
      dire("parcours-attente", MESSAGES.ouvertureEnCours);
    }
  });
  observer("feuille-code", surFeuille);
  observer("cycle-etat", surLigneDuCycle);
  observer("portabilite-etat", surLigneDePortabilite);
  observer("ajout-moyen-etat", surLigneDAjoutDeMoyen);
  observer("portabilite-refus", surRefusDePortabiliteSansCode);
  observer("retrait-codes-etat", surLigneDeRetraitDesCodes);
  observer("coquille-etat", surEtatDeLaCoquille);
  observer("coquille-rapport", surRapport);
}
