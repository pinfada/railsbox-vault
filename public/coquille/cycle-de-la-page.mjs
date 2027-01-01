// Le CYCLE de la page — démarrage, mort du Worker, bouton « Rouvrir » (#175 : scission de
// `public/main.mjs`).
//
// Ce module tient le déroulé des huit étapes de `docs/architecture.md`, la constatation de la mort
// du Worker (#163, ADR 0030) et le geste qui rouvre après elle (#171). Il ne décide d'aucune
// conduite lui-même : `src/coquille/` reste seul maître. Il ne parle aux trois autres modules de
// branchement que par le RELEVÉ et par le pont que `main.mjs` lui passe.

import { ISSUES_DETAPE, journalDuCycle } from "/src/coquille/cycle-de-vie.mjs";
import { brancherLeCycleSurLaRevocation } from "/src/coquille/cycle-sur-la-revocation.mjs";
import { brancherLesGestesDePortabilite } from "/src/coquille/gestes-de-portabilite.mjs";
import { monterLeRetraitDesCodes } from "/src/coquille/retrait-des-codes-page.mjs";
import { brancherLeGesteDeMiseAJour } from "/src/coquille/geste-de-mise-a-jour.mjs";
import { ETATS_DU_VOLUME } from "/src/coquille/etat-de-la-coquille.mjs";
import { mesurerLesCapacites } from "/src/coquille/capacites-de-la-coquille.mjs";
import { conduiteApresLaMort } from "/src/coquille/mort-du-worker.mjs";
import { monterLAjoutDeMoyen } from "/src/coquille/ajout-de-moyen.mjs";
import { monterLInterface } from "/src/coquille/interface-de-deverrouillage.mjs";
import { cadreApplicatif } from "/src/coquille/origines-de-la-coquille.mjs";
import { CODES_REFUS_COQUILLE, messageDeRefus } from "/src/coquille/refus-de-coquille.mjs";
import { derivationsDeLaPage } from "/src/coquille/derivation-dans-la-page.mjs";
import { RESERVE_PUBLIEE } from "./reserve-publiee.mjs";
import { viderLAdresseApplicative as viderParLaPage } from "./vidage-applicatif.mjs";

/** Paramètre du CHEMIN encadré (voir le raisonnement dans l'historique de `main.mjs` avant #175). */
const PARAMETRE_CHEMIN = "document-applicatif";

/**
 * @param {object} config
 * @param {object} config.rapport
 * @param {() => void} config.publier
 * @param {(nom: string) => void} config.mesurer
 * @param {(etat: string, texte: string) => void} config.terminer
 * @param {number} config.depart origine des mesures, l'évaluation du module
 * @param {boolean} config.encadree
 * @param {URLSearchParams} config.parametres
 * @param {{ canal: object, frontiere: object, verrouillage: object }} config.pont
 */
export function creerCycle({
  rapport,
  publier,
  mesurer,
  terminer,
  depart,
  encadree,
  parametres,
  pont,
}) {
  /** Le JOURNAL DU CYCLE. Il date depuis l'évaluation du module, comme les autres mesures. */
  const cycle = journalDuCycle({
    maintenant: () => Math.round((performance.now() - depart) * 10) / 10,
  });

  /** Publie le cycle dans le relevé. Appelé après chaque étape conclue. */
  function inscrire(etape, issue, motif = null) {
    cycle.conclure(etape, issue, motif);
    rapport.cycle = cycle.releve();
  }

  /**
   * ÉTAPE 1 — identités et compatibilité, mesurées ICI et pas dans la sonde (voir le raisonnement
   * dans l'historique de `main.mjs` avant #175).
   */
  const capacites = mesurerLesCapacites(globalThis);
  rapport.capacites = {
    presentes: capacites.presentes,
    manquantes: capacites.manquantes,
    suffisante: capacites.suffisante,
  };
  inscrire(
    "identites",
    capacites.suffisante ? ISSUES_DETAPE.franchie : ISSUES_DETAPE.indisponible,
    capacites.manquantes.length === 0 ? null : capacites.manquantes.join(","),
  );

  /** Ce que la mort du Worker de confiance a fait constater, quand elle a eu lieu. */
  let mortDuWorker = null;

  /** Le cadre que cette page peut créer (`null` tant que l'étape 3 n'est pas conclue, ou sans adresse). */
  let cibleDuCadre = null;
  let coffreConnu = false;
  let encadre = false;

  /**
   * CRÉE l'unique cadre, dès qu'un coffre existe et que l'étape 3 est conclue (#603, ADR 0069). Sans
   * coffre, l'adresse applicative doit rester libre : un cadre y empêcherait le vidage, ici ou ailleurs.
   */
  async function encadrer() {
    coffreConnu = true;
    if (cibleDuCadre === null || encadre || mortDuWorker !== null) return;
    encadre = true;
    const sessionAVider = await pont.repere.sessionAVider();
    if (mortDuWorker !== null) return;
    pont.frontiere.creerLeCadre(cibleDuCadre.url, { sessionAVider });
    inscrire("cadreEtPort", ISSUES_DETAPE.franchie);
    publier();
  }

  /** VIDE l'adresse applicative à la demande du Worker, juste avant qu'il écrive un coffre. */
  async function viderLAdresseApplicative() {
    // Sans adresse applicative, aucune application ne s'affiche ici : il n'y a rien à vider.
    if (rapport.origineApplicative === null) return { vide: true };
    if (encadre) {
      rapport.vidageManque = { motif: "cadre-present" };
      publier();
      return { vide: false };
    }
    const debut = performance.now();
    const { vide, motif, reste } = await viderParLaPage({
      origineApplicative: rapport.origineApplicative,
      emplacement: document.body,
      naitre: pont.repere.naitre,
    });
    rapport.mesures.vidageMs = Math.round(performance.now() - debut);
    if (!vide) rapport.vidageManque = { motif, reste };
    publier();
    return { vide, motif };
  }

  /** La poignée de l'interface, une fois montée. Elle ne détient aucune clé. */
  let interfaceDeDeverrouillage = null;

  /** Le bloc « Mettre à jour l'application » (#236 T2), branché avec les gestes du cycle. */
  let miseAJour = null;

  /** L'instant du dernier GESTE de l'utilisateur, origine des deux mesures de #162. */
  let departDuGeste = null;

  /**
   * Les deux dérivations que la PAGE fait elle-même, liées au canal privilégié de cette coquille.
   */
  const derivations = derivationsDeLaPage({
    demanderAuWorker: pont.canal.demanderAuWorker,
    urlDuWorker: new URL("../derivation-worker.mjs", import.meta.url),
  });

  function estMort() {
    return mortDuWorker !== null;
  }

  /** Le dernier constat de mort, TEL QUEL (`null` si le Worker vit). */
  function mortDuWorkerActuel() {
    return mortDuWorker;
  }

  /** Le refus que TOUT geste reçoit une fois la mort constatée. Il porte SON code, pas un autre. */
  function refusDeMort() {
    return Object.assign(new Error(messageDeRefus(CODES_REFUS_COQUILLE.workerMort)), {
      code: CODES_REFUS_COQUILLE.workerMort,
    });
  }

  /**
   * N'exécute un geste que si le Worker vit. Sinon, le refus TYPÉ, tout de suite.
   */
  function siVivant(geste) {
    return mortDuWorker === null ? geste() : Promise.reject(refusDeMort());
  }

  /**
   * CONSTATE la mort, une fois, et tient la conduite : refuser tout service jusqu'à un geste
   * explicite.
   *
   * @param {string} cause une valeur de `CAUSES_DE_MORT`
   */
  function constaterLaMort(cause, { offrirLeGesteQuiRouvre = true } = {}) {
    if (mortDuWorker !== null) return mortDuWorker;
    pont.verrouillage.surveillance.desarmer();
    mortDuWorker = conduiteApresLaMort({
      cause,
      etatConnu: rapport.etat,
      barrieres: rapport.barrieres,
    });
    rapport.etat = mortDuWorker.etat;
    rapport.workerMort = {
      cause,
      code: mortDuWorker.code,
      interfaceRemontee: mortDuWorker.interfaceRemontee,
      derivationPermise: mortDuWorker.derivationPermise,
      pousseeDeBarriere: mortDuWorker.pousseeDeBarriere,
      kekRetenue: mortDuWorker.kekRetenue,
    };
    pont.canal.rejeterTout(refusDeMort);
    // La mort est un FAIT : la table la range partout (e7). Appliquée après le rejet des demandes en vol,
    // pour que l'envoi d'une révocation en vol devienne un doute, jamais un refus.
    pont.revocation.appliquer({ type: "worker-mort" });
    remonterLInterface();
    if (offrirLeGesteQuiRouvre) offrirLaReouverture();
    publier();
    terminer("worker-mort", `coquille:worker-mort:${cause}`);
    return mortDuWorker;
  }

  /**
   * REMONTE l'interface de déverrouillage après une mort. Montrée, pas actionnée.
   */
  function remonterLInterface() {
    if (interfaceDeDeverrouillage !== null) return;
    interfaceDeDeverrouillage = monterLInterface({
      document,
      racine: document,
      demander: () => Promise.reject(refusDeMort()),
      deriverPhrase: () => Promise.reject(refusDeMort()),
      deriverPasskey: () => Promise.reject(refusDeMort()),
      agent: navigator.userAgent,
      portes: pont.revocation,
      reessayer: () => Promise.reject(refusDeMort()),
    });
  }

  /**
   * OFFRE le geste qui ROUVRE : un bouton, révélé par la mort, qui RECHARGE la coquille.
   */
  function offrirLaReouverture() {
    const bouton = document.querySelector("#rouvrir-la-coquille");
    if (bouton === null) return;
    bouton.hidden = false;
    bouton.addEventListener("click", () => location.reload(), { once: true });
  }

  /**
   * Marque une surveillance NEUTRALISÉE. Ce n'est pas une conduite : c'est l'absence de conduite.
   */
  const SANS_SURVEILLANCE = Object.freeze({
    cause: "neutralisee",
    etat: ETATS_DU_VOLUME.indisponible,
    code: CODES_REFUS_COQUILLE.capaciteManquante,
  });

  async function demarrer() {
    if (encadree) {
      return terminer("refusee", "coquille:encadree-refusee");
    }
    if (!capacites.suffisante) {
      mortDuWorker = SANS_SURVEILLANCE;
      pont.canal.terminerLeWorker();
      return terminer(
        "indisponible",
        `coquille:capacite-manquante:${capacites.manquantes.join(",")}`,
      );
    }
    const cible = cadreApplicatif(
      location.origin,
      parametres.get(PARAMETRE_CHEMIN),
      RESERVE_PUBLIEE?.origines,
    );
    rapport.origineApplicative = cible?.origineApplicative ?? null;

    const premierEtat = await pont.canal.demanderLEtatPrivilegie();
    if (mortDuWorker !== null) return;
    rapport.exclusivite = premierEtat.exclusivite ?? null;
    inscrire("exclusiviteEtCanal", ISSUES_DETAPE.franchie, rapport.exclusivite?.verdict ?? null);
    rapport.canalPrivilegie = "etabli";
    rapport.journal.push("canal-privilegie-etabli");
    mesurer("canalPrivilegieMs");
    publier();

    interfaceDeDeverrouillage = monterLInterface({
      document,
      racine: document,
      demander: pont.canal.demanderAuWorker,
      deriverPhrase: (appel) => siVivant(() => derivations.deriverPhrase(appel)),
      deriverPasskey: (appel) => siVivant(() => derivations.deriverPasskey(appel)),
      agent: navigator.userAgent,
      portes: pont.revocation,
      // « Réessayer » (#231) : la relecture est celle du MAGASIN (la sonde du stockage, puis l'inventaire),
      // puis l'état publié — sans recharger.
      reessayer: async () => {
        await pont.revocation.reessayerLaLecture();
        await pont.canal.demanderLEtat();
      },
      surEtat: (reponse) => {
        rapport.etat = reponse.etat;
        rapport.barrieres = reponse.barrieres;
        rapport.journal.push("volume-ouvert");
        pont.verrouillage.refletDeLEtat();
        publier();
        // Le déphasage se constate une fois le coffre OUVERT, avant tout démarrage (#236 T2).
        if (reponse.etat === ETATS_DU_VOLUME.ouvert) void miseAJour?.constater();
      },
      surMesure: (instant) => {
        if (instant === "geste") {
          departDuGeste = performance.now();
          return;
        }
        if (departDuGeste === null) return;
        const ecoule = Math.round((performance.now() - departDuGeste) * 10) / 10;
        rapport.mesures[instant === "annonce" ? "annonceApresLeGesteMs" : "deverrouillageMs"] =
          ecoule;
        publier();
      },
    });
    pont.interface = interfaceDeDeverrouillage;
    monterLAjoutDeMoyen({
      racine: document,
      demander: pont.canal.demanderAuWorker,
      deriverNouvellePhrase: (appel) => siVivant(() => derivations.deriverNouvellePhrase(appel)),
      deriverNouvellePasskey: () => siVivant(() => derivations.deriverNouvellePasskey()),
      portes: pont.revocation,
      agent: navigator.userAgent,
    });
    // La première lecture de l'inventaire est celle du MAGASIN : rien n'est publié avant qu'il l'ait acceptée.
    pont.revocation.demarrer();
    await pont.revocation.attendre((etat) => etat.phase !== "F0" && etat.phase !== "FL");
    await pont.canal.demanderLEtat();
    rapport.journal.push("interface-de-deverrouillage-montee");
    const gestes = brancherLeCycleSurLaRevocation({
      // La table de la révocation tranche aussi le verrouillage (e14) : la liaison est dans `src/`, mutée.
      revocation: pont.revocation,
      racine: document,
      demander: pont.canal.demanderAuWorker,
      cycle,
      rapport,
      publier,
      ...pont.verrouillage.gestesDeVerrouillage(),
    });
    pont.verrouillage.definirGesteDeVerrouillage(gestes.verrouillerLeCoffre);
    miseAJour = brancherLeGesteDeMiseAJour({
      racine: document,
      demander: pont.canal.demanderAuWorker,
      rapport,
      publier,
      demarrer: gestes.demarrerLApplication,
    });
    // Sauvegarder et restaurer (#207, ADR 0039). La restauration ÉCRIT l'enveloppe : elle passe par
    // `modifier`, qui relit l'inventaire après l'issue. La révocation n'est plus un geste d'ici (#265).
    pont.portabilite = brancherLesGestesDePortabilite({
      racine: document,
      demander: pont.canal.demanderAuWorker,
      rapport,
      publier,
      modifier: pont.revocation.modifier,
      lirePublic: pont.revocation.lirePublic,
      relireLInventaire: pont.revocation.relireLInventaire,
      causeDeLEchec: pont.revocation.causeDeLEchec,
    });
    // Retirer les autres codes de récupération (#218) : confirmation en deux temps, passe par
    // `modifier` (C2-3), ferme le lien `blob:` de sauvegarde (MEDIUM-1).
    monterLeRetraitDesCodes({
      racine: document,
      demander: pont.canal.demanderAuWorker,
      portes: pont.revocation,
      retirerLeLien: () => pont.portabilite?.retirerLeLien(),
      rapport,
      publier,
    });

    inscrire("backendPuisVm", ISSUES_DETAPE.differee, "volume-verrouille");
    publier();

    if (cible === null) return terminer("sans-cadre", "coquille:origine-applicative-indeterminee");
    if (!cycle.peutEncadrer()) {
      return terminer("erreur", `coquille:erreur:${CODES_REFUS_COQUILLE.etapeHorsOrdre}`);
    }
    cibleDuCadre = cible;
    // Seul un stockage LU dit qu'il n'y a pas de coffre. Absent ou muet, il laisse l'ordre d'avant l'ADR
    // 0069 : s'il revient, ce cadre-ci fait refuser la naissance d'un coffre jusqu'au rechargement.
    if (coffreConnu || rapport.etat !== ETATS_DU_VOLUME.verrouille) await encadrer();
    else inscrire("cadreEtPort", ISSUES_DETAPE.differee, "aucun-coffre");
    return terminer("prete", "coquille:prete");
  }

  return {
    demarrer() {
      return demarrer().catch((erreur) => {
        if (mortDuWorker !== null) return;
        rapport.requetesRefusees += 1;
        rapport.refusDeRequete[CODES_REFUS_COQUILLE.typeInconnu] =
          (rapport.refusDeRequete[CODES_REFUS_COQUILLE.typeInconnu] ?? 0) + 1;
        terminer("erreur", `coquille:erreur:${String(erreur?.code ?? "demarrage")}`);
      });
    },
    estMort,
    mortDuWorkerActuel,
    constaterLaMort,
    encadrer,
    viderLAdresseApplicative,
    refusDeMort,
    siVivant,
  };
}
