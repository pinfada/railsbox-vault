// Le PARCOURS GUIDÉ de la coquille (#193, ADR 0040) : un seul chemin, un écran à la fois.
//
// Ce module ne décide AUCUN geste. Les gestes — ouvrir, créer le moyen de récupération, démarrer,
// verrouiller, sauvegarder, restaurer, révoquer — sont ceux de `src/coquille/`, inchangés. Il décide
// des choses d'ORDRE seulement :
//
//  - quel ÉCRAN montrer, d'après ce que la coquille a publié (le coffre, ses moyens), la PROGRESSION
//    de la personne et le moteur ;
//  - où mène chaque geste réussi, et ce que la progression en retient ;
//  - quel TEXTE la page écrit : les textes eux-mêmes sont dans `textes-du-parcours.mjs`, réexportés
//    ici, pour que la page de relecture (`tools/relecture-parcours.mjs`) les reproduise sans dériver.
//
// Il est pur — ni DOM, ni stockage, ni horloge — pour être éprouvé sans navigateur, comme le reste du
// répertoire. La page (`public/coquille/parcours-de-la-page.mjs`) ne fait que l'appliquer.
//
// ## Où vit la progression (revue de la PR #213, constats 1 et 2)
//
// Dans un petit fichier de l'OPFS de l'origine de confiance, `parcours.json`, que la page lit au
// chargement et réécrit à chaque pas. Il porte l'étape atteinte, d'où vient le coffre (créé ici ou
// restauré), deux faits sur le code de récupération (rendu ou non, sa version), et deux INDICES :
// la feuille a-t-elle déjà été éprouvée, la visite est-elle finie. JAMAIS le code :
// `ecrireProgression` ne recopie que ces champs, un par un.
//
// L'URL demande une étape. `etapeAdmise` la borne à l'étape mémorisée dans l'OPFS.

// Le code est proposé après la première réponse réussie de Rails. La preuve demeure dans le Worker
// de confiance : `parcours.json` est réinscriptible (VULN-04) et ne choisit que le premier formulaire
// d'un coffre verrouillé. Une ouverture de routine mène à l'application.

import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { GROUPES } from "./saisie-du-code.mjs";
import { ECRANS, ETAPES, MESSAGES } from "./textes-du-parcours.mjs";

export { SURCOUT_MESURE_DE_L_OUVERTURE_MS, attenteDeLaPhrase } from "./durees-annoncees.mjs";
export {
  ECRANS,
  ECRANS_DE_L_ENTREE,
  ETAPES,
  LIBELLES_DE_LA_PAGE,
  PRINCIPAL_DE_L_ECRAN,
  PROMESSE,
  LIBELLES_DES_BLOCS,
  LIMITE_DE_FIREFOX,
  MESSAGES,
  STATUTS,
  texteDAttenteDeLaPhrase,
} from "./textes-du-parcours.mjs";

const CODE_RESTAURATION_INTERROMPUE = CODES_REFUS_COQUILLE.restaurationInterrompue;

/**
 * Les refus d'INVENTAIRE : ceux que le Worker rend avant tout geste, et qui disent que le coffre de
 * cet appareil ne s'ouvre pas ici (ADR 0039, décisions 4 et 8).
 */
export const REFUS_D_INVENTAIRE = Object.freeze([
  CODES_REFUS_COQUILLE.coffreAnterieur,
  CODES_REFUS_COQUILLE.disqueDUnAutreCoffre,
  CODES_REFUS_COQUILLE.coffreServiSansManifeste,
  CODES_REFUS_COQUILLE.restaurationInterrompue,
]);

/** Les états du coffre tels que le parcours les distingue. */
export const COFFRE = Object.freeze({
  inconnu: "inconnu",
  absent: "absent",
  verrouille: "verrouille",
  ouvert: "ouvert",
  refuse: "refuse",
  /**
   * Le stockage du navigateur ne répond pas pour l'instant : l'inventaire du coffre est INCONNU, ni
   * « absent » (qui proposerait de CRÉER un coffre à qui en possède un) ni « refusé » (#231).
   */
  inaccessible: "inaccessible",
});

/**
 * Les BLOCS de gestes que la page porte, chacun marqué `data-bloc` dans `public/index.html`. Un écran
 * n'en montre que quelques-uns ; l'ordre du document est celui du parcours, donc l'ordre du focus.
 */
export const BLOCS = Object.freeze([
  "reessayer",
  "commencer",
  "ancre",
  "phrase",
  "passkey",
  "perdu",
  "code",
  "feuille-annonce",
  "feuille-revenir",
  "nouveau-code",
  "feuille",
  "revoir",
  "application",
  "verrouiller",
  "espace-de-travail",
  "sauvegarde",
  "restauration",
  "retirer-codes",
  "ajouter-phrase",
  "ajouter-passkey",
  // Les blocs de la VUE (#265) : écrits dans le conteneur d'affichage, dans l'ordre où la vue les écrit.
  "impose",
  "fin",
  "vue-codes",
  "sans-revoquer",
  "revocation",
  "continuer",
  "retour",
]);

/** D'où vient le coffre de cet appareil, pour le parcours. */
export const ORIGINES_DU_COFFRE = Object.freeze({
  creation: "creation",
  restauration: "restauration",
});

/** Le fichier OPFS de la progression, à la racine de l'origine de confiance. */
export const FICHIER_DE_PROGRESSION = "parcours.json";

/** Le format de `parcours.json`. Le format 1 (avant #239) se relit ; seul le format 2 s'écrit. */
export const FORMAT_DE_PROGRESSION = 2;

/** La progression d'une personne qui n'a encore rien fait. */
export const PROGRESSION_INITIALE = figerProgression({
  etapeAtteinte: 1,
  origine: ORIGINES_DU_COFFRE.creation,
  code: { rendu: false, version: null },
  feuilleEprouvee: false,
  visiteTerminee: false,
  revocationFaite: false,
});

function figerProgression({
  etapeAtteinte,
  origine,
  code,
  feuilleEprouvee,
  visiteTerminee,
  revocationFaite = false,
}) {
  return Object.freeze({
    version: FORMAT_DE_PROGRESSION,
    etapeAtteinte,
    origine,
    code: Object.freeze({ rendu: code.rendu, version: code.version }),
    feuilleEprouvee,
    visiteTerminee,
    // Le FAIT que la révocation a eu lieu (#223) : l'étape 9 atteinte ne le dit pas.
    revocationFaite,
  });
}

/**
 * Relit la progression écrite. Tout ce qui n'a pas EXACTEMENT sa forme vaut la progression initiale :
 * un fichier abîmé revient au début. Même bien formé, il ne prouve rien du code : ses faits sur le
 * code sont remis à l'initiale (amendement du 17/09/2026, gardé), et `feuilleEprouvee` n'est qu'un
 * INDICE qui choisit un formulaire, jamais un écran de travail (#239).
 *
 * @param {string | null | undefined} texte
 */
export function lireProgression(texte) {
  let brut;
  try {
    brut = JSON.parse(String(texte ?? ""));
  } catch {
    return PROGRESSION_INITIALE;
  }
  if (progressionDuFormat1(brut)) {
    // Un fichier d'avant #239 ne sait rien d'une feuille éprouvée : l'indice part à faux, et le
    // coffre demandera son code UNE fois, ce qui inscrira la preuve.
    return figerProgression({
      ...PROGRESSION_INITIALE,
      etapeAtteinte: brut.etapeAtteinte,
      origine: brut.origine,
    });
  }
  if (!progressionBienFormee(brut)) return PROGRESSION_INITIALE;
  return figerProgression({
    ...brut,
    code: PROGRESSION_INITIALE.code,
    revocationFaite: brut.revocationFaite === true,
  });
}

function champsCommunsAdmis(brut, cles, version) {
  if (brut === null || typeof brut !== "object" || Array.isArray(brut)) return false;
  if (Object.keys(brut).sort().join(",") !== cles) return false;
  const { etapeAtteinte, origine, code } = brut;
  if (brut.version !== version || !Number.isInteger(etapeAtteinte) || etapeAtteinte < 1) {
    return false;
  }
  if (etapeAtteinte > ETAPES.length || !Object.values(ORIGINES_DU_COFFRE).includes(origine)) {
    return false;
  }
  if (code === null || typeof code !== "object" || Array.isArray(code)) return false;
  const versionAdmise =
    code.version === null || (Number.isInteger(code.version) && code.version > 0);
  return typeof code.rendu === "boolean" && versionAdmise;
}

function progressionDuFormat1(brut) {
  if (!champsCommunsAdmis(brut, "code,etapeAtteinte,origine,version", 1)) return false;
  const cles = Object.keys(brut.code).sort().join(",");
  return cles === "confirme,rendu,version" && typeof brut.code.confirme === "boolean";
}

function progressionBienFormee(brut) {
  // Écrit avant #223, le format 2 n'avait pas `revocationFaite` : il se relit encore, sans révocation.
  const cles =
    typeof brut?.revocationFaite === "boolean"
      ? "code,etapeAtteinte,feuilleEprouvee,origine,revocationFaite,version,visiteTerminee"
      : "code,etapeAtteinte,feuilleEprouvee,origine,version,visiteTerminee";
  if (!champsCommunsAdmis(brut, cles, FORMAT_DE_PROGRESSION)) return false;
  if (Object.keys(brut.code).sort().join(",") !== "rendu,version") return false;
  return typeof brut.feuilleEprouvee === "boolean" && typeof brut.visiteTerminee === "boolean";
}

/** Le texte écrit dans `parcours.json` : les champs, un par un, et rien d'autre. */
export function ecrireProgression(progression) {
  return JSON.stringify(figerProgression(progression));
}

/**
 * Ce qu'un pas du parcours change à la progression. Rend une NOUVELLE progression.
 *
 * @param {object} progression
 * @param {"etape" | "coffre-cree" | "code-rendu" | "feuille" | "visite-terminee"
 *   | "revocation-faite" | "restauree"} evenement
 * @param {number | boolean | null} [valeur] l'étape (`etape`), la version du code (`code-rendu`), ou
 *   ce que le Worker a constaté de la feuille (`feuille`)
 */
export function progressionApres(progression, evenement, valeur = null) {
  if (evenement === "etape") {
    const etapeAtteinte = Math.max(progression.etapeAtteinte, valeur);
    return figerProgression({ ...progression, etapeAtteinte });
  }
  // Un coffre NEUF n'hérite de rien : ni d'une feuille éprouvée, ni d'un code d'un coffre abandonné.
  if (evenement === "coffre-cree")
    return figerProgression({ ...PROGRESSION_INITIALE, etapeAtteinte: 4 });
  if (evenement === "code-rendu") {
    return figerProgression({ ...progression, code: { rendu: true, version: valeur } });
  }
  // Ce que le Worker a CONSTATÉ, recopié comme indice : vrai, la feuille a ouvert ce coffre ; faux,
  // aucune feuille présente ne l'a fait (retirée, ou jamais éprouvée).
  if (evenement === "feuille") {
    const feuilleEprouvee = valeur === true;
    return figerProgression({
      ...progression,
      feuilleEprouvee,
      etapeAtteinte: feuilleEprouvee
        ? Math.max(progression.etapeAtteinte, 4)
        : progression.etapeAtteinte,
    });
  }
  if (evenement === "visite-terminee") {
    return figerProgression({ ...progression, visiteTerminee: true });
  }
  if (evenement === "revocation-faite") {
    return figerProgression({ ...progression, revocationFaite: true });
  }
  if (evenement === "restauree") {
    return figerProgression({
      ...PROGRESSION_INITIALE,
      origine: ORIGINES_DU_COFFRE.restauration,
      etapeAtteinte: 8,
    });
  }
  throw new Error(`Événement de progression inconnu : ${evenement}`);
}

/**
 * L'étape que la page admet : celle que l'URL DEMANDE, jamais au-delà de celle que la personne a
 * atteinte. Sans demande, la personne reprend là où elle en était.
 *
 * @param {number | null} demandee
 * @param {{ etapeAtteinte: number }} progression
 */
export function etapeAdmise(demandee, progression) {
  if (demandee === null) return progression.etapeAtteinte;
  return Math.min(demandee, progression.etapeAtteinte);
}

/**
 * Les sous-états de l'étape 3 quand la feuille est affichée DANS CETTE PAGE : annoncée, affichée,
 * puis recopiée — le code est encore dans le document, et la personne peut le revoir tant qu'elle n'a
 * pas verrouillé (#239 : la confirmation EST une ouverture par le code, après verrouillage).
 */
export const SOUS_ETATS_DU_CODE = Object.freeze({
  annonce: "annonce",
  feuille: "feuille",
  recopie: "recopie",
});

/**
 * Lit le numéro d'étape de l'URL. Tout ce qui n'est pas un entier de 1 à 9 vaut « aucune étape ».
 *
 * @param {string | null | undefined} texte
 * @returns {number | null}
 */
export function etapeDeLURL(texte) {
  if (typeof texte !== "string" || !/^[1-9]$/.test(texte)) return null;
  return Number(texte);
}

/**
 * L'ÉCRAN à montrer. C'est la seule fonction qui choisit, et elle ne choisit que parmi `ECRANS`.
 *
 * `nombreDeCodes` est le COMPTE des feuilles que le coffre porte (#214). Sans lui, la ligne des
 * moyens dit seulement qu'il en existe une : c'est le repli, et il suffit à tout ce qui précède
 * l'étape 3.
 *
 * `feuilleEprouvee` est ce que le Worker de confiance a CONSTATÉ du coffre ouvert (#239) : un code
 * encore présent dans l'enveloppe l'a ouvert sur cet appareil. L'indice de `parcours.json` ne
 * remplace jamais ce constat.
 *
 * @param {{ pointeur: number | null, coffre: string, moyens?: string[], nombreDeCodes?: number,
 *           feuilleEprouvee?: boolean, progression?: object, sousEtatDuCode?: string,
 *           fin?: string | null, sansRevoquer?: boolean, phrasePerdue?: boolean,
 *           nouveauCodeDemande?: boolean, codeDemande?: boolean, ouvrirAutrement?: boolean,
 *           premiereReponse?: boolean, refus?: string | null, moteur?: string }} observation
 * @returns {string} une clé de `ECRANS`
 */
export function ecranCourant({
  pointeur,
  coffre,
  moyens = [],
  nombreDeCodes = moyens.includes("recuperation") ? 1 : 0,
  feuilleEprouvee = false,
  progression = PROGRESSION_INITIALE,
  sousEtatDuCode = SOUS_ETATS_DU_CODE.annonce,
  fin = null,
  sansRevoquer = false,
  phrasePerdue = false,
  nouveauCodeDemande = false,
  codeDemande = false,
  ouvrirAutrement = false,
  premiereReponse = false,
  refus = null,
  moteur = "chromium",
}) {
  // Une restauration COUPÉE se répare par le même geste (ADR 0039, décision 4) : l'écran qui la
  // montre est celui de la restauration, et non un refus sans issue.
  if (coffre === COFFRE.refuse)
    return refus === CODE_RESTAURATION_INTERROMPUE ? "restaurer" : "refuse";
  if (coffre === COFFRE.inaccessible) return "inaccessible";
  if (coffre === COFFRE.absent) return ecranSansCoffre(pointeur);
  if (coffre === COFFRE.verrouille)
    return ecranVerrouille(
      pointeur,
      moyens,
      progression,
      nouveauCodeDemande || ouvrirAutrement,
      phrasePerdue,
      premiereReponse,
    );
  if (coffre === COFFRE.ouvert) {
    return ecranOuvert({
      pointeur,
      nombreDeCodes,
      feuilleEprouvee,
      progression,
      sousEtatDuCode,
      // La fin offerte par l'ÉTAT (S3) ; l'indice persisté (#223) n'en choisit jamais d'autre (D4).
      fin,
      sansRevoquer,
      nouveauCodeDemande,
      codeDemande,
      moteur,
    });
  }
  return "chargement";
}

function ecranSansCoffre(pointeur) {
  if (pointeur === 7) return "restaurer";
  if (pointeur === 2) return "choisir";
  return "creer";
}

function ecranVerrouille(
  pointeur,
  moyens,
  progression,
  ouvrirAutrement,
  phrasePerdue,
  premiereReponse,
) {
  const ouvrableSansCode = moyens.includes("phrase") || moyens.includes("webauthn-prf");
  if (!ouvrableSansCode) return "recuperer";
  // « J'ai oublié ma phrase » montre le formulaire du code SANS déplacer la visite (QA de #244) : ce
  // n'est pas l'étape 8, c'est une ouverture de routine par un autre moyen.
  if (moyens.includes("recuperation") && (pointeur === 8 || phrasePerdue)) return "recuperer";
  // L'indice choisit le premier formulaire des coffres anciens. L'étape 3 reste la destination
  // historique d'un verrouillage demandé pour éprouver la feuille.
  const verification = pointeur === 3 || (!premiereReponse && !progression.feuilleEprouvee);
  if (moyens.includes("recuperation") && !ouvrirAutrement && verification) {
    return "code-verifier";
  }
  return "rouvrir";
}

function ecranOuvert({
  pointeur,
  nombreDeCodes,
  feuilleEprouvee,
  progression,
  sousEtatDuCode,
  fin,
  sansRevoquer,
  nouveauCodeDemande,
  codeDemande,
  moteur,
}) {
  // La feuille est DANS cette page : on la recopie, puis on verrouille pour l'éprouver.
  if (sousEtatDuCode === SOUS_ETATS_DU_CODE.feuille) return "code-feuille";
  if (sousEtatDuCode === SOUS_ETATS_DU_CODE.recopie && !feuilleEprouvee) {
    return "code-a-verrouiller";
  }
  if (!feuilleEprouvee) {
    if (nouveauCodeDemande || (codeDemande && nombreDeCodes === 0)) return "code-annonce";
    if (codeDemande) return "code-a-verifier";
  }
  const parEtape = {
    5: "verrouiller",
    6: "sauvegarder",
    7: "restaurer-ailleurs",
    8: nombreDeCodes > 0 ? "recuperer-preparer" : "recuperer-sans-code",
    // L'étape 9 est FACULTATIVE (décision du 19/09/2026) : une visite ne détruit pas le moyen
    // d'ouverture quotidien de la personne.
    9: fin ?? (sansRevoquer ? "termine-sans-revoquer" : "revoquer"),
  };
  const choisi = parEtape[pointeur] ?? (progression.visiteTerminee ? "accueil" : "travailler");
  if (moteur === "firefox" && (choisi === "travailler" || choisi === "accueil")) {
    return "travailler-sans-application";
  }
  return choisi;
}

/** La preuve du Worker est la seule chose qui acquitte le rappel après le premier service. */
export function rappelDuCodeEstDu({ premiereReponse, feuilleEprouvee }) {
  return premiereReponse === true && feuilleEprouvee !== true;
}

/** Les écrans qui montrent l'APPLICATION : l'étape 4 de la visite, et l'accueil d'après la visite. */
export const ECRANS_DE_L_APPLICATION = Object.freeze(["travailler", "accueil"]);

/** Les écrans où « Revenir à mon application » ramène à l’étape 4. */
export const ECRANS_AVEC_RETOUR = Object.freeze([
  "code-annonce",
  "code-a-verifier",
  "verrouiller",
  "sauvegarder",
  "restaurer-ailleurs",
  "recuperer-preparer",
  "recuperer-sans-code",
  "revoquer",
  "etat-du-coffre",
  "termine",
  "termine-sans-attestation",
  "termine-sans-revoquer",
]);

/**
 * Où mène un geste réussi, depuis un écran. Rend l'étape atteinte, ou `null` si le geste ne déplace
 * pas la personne.
 *
 * Une ouverture de ROUTINE mène à l'application : l'étape 4. Seules trois ouvertures sont des
 * EXERCICES de la visite, et avancent : celle de l'étape 5 (verrouiller puis rouvrir), celle de
 * l'étape 8 (récupérer par le code) et celle qui éprouve la feuille — qui mène à 4
 * elle aussi. « Continuer » depuis l'application mène à la prochaine étape NON jouée.
 *
 * @param {string} ecranId
 * @param {string} evenement
 * @param {number | null} pointeur l'étape montrée avant le geste
 * @param {number} [etapeAtteinte] la plus lointaine étape atteinte, pour « Continuer »
 * @returns {number | null}
 */
export function etapeApres(ecranId, evenement, pointeur, etapeAtteinte = 4) {
  if (evenement === "retour") return ECRANS_AVEC_RETOUR.includes(ecranId) ? 4 : null;
  const transitions = {
    "creer:commencer": 2,
    "creer:j-ai-une-sauvegarde": 7,
    "choisir:ouverture": 4,
    "code-verifier:ouverture": pointeur === 5 ? 6 : 4,
    "travailler:continuer": prochaineEtapeNonJouee(etapeAtteinte),
    "rouvrir:ouverture": pointeur === 5 ? 6 : 4,
    "sauvegarder:continuer": 7,
    "restaurer-ailleurs:continuer": 8,
    "restaurer:restauree": 8,
    "recuperer:ouverture": pointeur === 8 ? 9 : 4,
  };
  const cible = transitions[`${ecranId}:${evenement}`];
  return cible === undefined ? null : cible;
}

/** La prochaine étape que la visite n'a pas encore jouée, depuis l'application. */
function prochaineEtapeNonJouee(etapeAtteinte) {
  return Math.min(Math.max(etapeAtteinte, 5), ETAPES.length);
}

/** Le titre de l'étape qui suit un écran, pour l'annoncer. `null` après la dernière. */
export function etapeSuivante(ecranId) {
  const rang = ECRANS[ecranId]?.etape ?? null;
  if (rang === null || rang >= ETAPES.length) return null;
  return ETAPES[rang];
}

/**
 * « Où suis-je » : les neuf étapes, chacune passée, en cours, à venir — ou non jouée, pour un coffre
 * restauré dont les six premières étapes ont eu lieu ailleurs. Une étape est « passée » quand la
 * visite est allée au-delà ; la visite FINIE, aucune n'est en cours ni à venir (QA de #244 : l'accueil
 * disait « 5 à 9 à venir » sous « La visite est finie »).
 *
 * @param {string} ecranId
 * @param {string} [origine]
 * @param {{ etapeAtteinte?: number, visiteTerminee?: boolean }} [progression]
 * @returns {{ rang: number, titre: string, statut: string }[]}
 */
export function ouSuisJe(ecranId, origine = ORIGINES_DU_COFFRE.creation, progression = {}) {
  // L'écran de restauration est celui d'un appareil qui n'a rien joué : les étapes 1 à 6 n'y ont pas
  // eu lieu (#266 m3). Mais tant que la restauration n'a pas eu lieu, rien n'est dit « restauré ».
  const restaure = origine === ORIGINES_DU_COFFRE.restauration;
  const nonJouee = restaure ? "non-jouee" : ecranId === "restaurer" ? "non-jouee-ici" : null;
  const finie = progression.visiteTerminee === true;
  const courante = finie ? 0 : (ECRANS[ecranId]?.etape ?? 0);
  const atteinte = finie ? ETAPES.length + 1 : Math.max(progression.etapeAtteinte ?? 0, courante);
  return ETAPES.map(({ rang, titre }) => {
    if (nonJouee !== null && rang < 7) return { rang, titre, statut: nonJouee };
    if (rang === courante) return { rang, titre, statut: "en-cours" };
    if (rang === 9 && ecranId === "termine-sans-revoquer") {
      return { rang, titre, statut: "sans-revoquer" };
    }
    if (rang < atteinte) return { rang, titre, statut: "passee" };
    return { rang, titre, statut: "a-venir" };
  });
}

/**
 * Le rang affiché (« Étape 5 sur 9 ») : seulement pendant la VISITE, et seulement quand l'écran est
 * l'étape en cours. Hors de la visite — une ouverture de routine, l'accueil, la phrase oubliée —, un
 * titre ne porte pas de numéro (QA de #244).
 *
 * @param {string} ecranId
 * @param {number | null} pointeur
 * @param {{ visiteTerminee?: boolean }} progression
 * @returns {number | null}
 */
export function rangAffiche(ecranId, pointeur, progression) {
  const rang = ECRANS[ecranId]?.etape ?? null;
  if (rang === null || progression.visiteTerminee === true || ecranId === "accueil") return null;
  if ((ecranId === "rouvrir" || ecranId === "recuperer") && pointeur !== rang) return null;
  return rang;
}

/**
 * Lit une LIGNE D'ÉTAT publiée par les gestes (`cycle:demarrage-refuse:VAULT_…`,
 * `portabilite:sauvegarde-prete:1024`, `coquille:worker-mort:silence`).
 *
 * @param {string | null | undefined} texte
 * @returns {{ famille: string, evenement: string, code: string | null, detail: string | null } | null}
 */
export function lireLigneDEtat(texte) {
  const brut = String(texte ?? "").trim();
  const morceaux = brut.split(":");
  if (morceaux.length < 2 || morceaux[0] === "" || morceaux[1] === "") return null;
  const [famille, evenement, ...reste] = morceaux;
  const detail = reste.length === 0 ? null : reste.join(":");
  const code = detail !== null && /^VAULT_[A-Z0-9_]+$/.test(detail) ? detail : null;
  return { famille, evenement, code, detail };
}

/**
 * Le code qu'une conduite technique porte à sa fin, entre parenthèses (`conduiteDeRefus`,
 * `conduiteDePortabilite`).
 *
 * @param {string | null | undefined} texte
 * @returns {string | null}
 */
export function codeEnFinDeTexte(texte) {
  const trouve = /\((VAULT_[A-Z0-9_]+)\)\s*$/.exec(String(texte ?? ""));
  return trouve === null ? null : trouve[1];
}

/**
 * Les boutons d'un GESTE LONG : un second clic pendant qu'il court perd le premier (#215). La page
 * les ferme tant qu'un geste est en cours ; `ouvrir-par-code` n'y est pas, l'interface le tient.
 */
export const GESTES_LONGS = Object.freeze([
  "ouvrir-par-phrase",
  "ouvrir-par-passkey",
  "creer-recuperation",
  "demarrer-application",
  "reprendre-l-installation",
  // Le bloc de mise à jour (recette QA de la PR #249, Q6) : rien ne s'y clique pendant un geste long.
  "sauvegarder-avant-mise-a-jour",
  "mettre-a-jour-l-application",
  "plus-tard",
  "verrouiller-le-coffre",
  "parcours-enregistrer-code",
  "sauvegarder-le-coffre",
  "restaurer-le-coffre",
  "ajouter-phrase",
  "ajouter-passkey",
  // « Révoquer… » n'y est plus (#265) : ses boutons sont écrits par la VUE, que la page ne ferme pas à la
  // main — fermer c'est dériver `aria-disabled` de la table (C2-2), jamais poser `disabled`.
]);

/**
 * Un geste est-il EN COURS, d'après ce que les gestes publient ?
 *
 * @param {{ ligneDuCycle?: string | null, ligneDePortabilite?: string | null,
 *           attenteDuDeverrouillage?: string | null }} releves
 */
export function unGesteEstEnCours({
  ligneDuCycle = null,
  ligneDePortabilite = null,
  attenteDuDeverrouillage = null,
}) {
  const enCours = (texte) => lireLigneDEtat(texte)?.evenement.endsWith("-en-cours") === true;
  if (enCours(ligneDuCycle) || enCours(ligneDePortabilite)) return true;
  return String(attenteDuDeverrouillage ?? "").trim() !== "";
}

/**
 * Les refus du RELAIS qui méritent une alerte : seulement ceux comptés APRÈS qu'un démarrage a
 * abouti. Pendant le boot, le cadre montre sa page d'attente et ses requêtes refusées sont normales
 * (revue de la PR #213, constat 6) ; sans démarrage abouti, aucune.
 *
 * @param {{ comptes?: Record<string, number>, reference: Record<string, number> | null }} releves
 * @returns {string[]} les codes dont le compte a augmenté depuis la référence
 */
export function refusDeRelaisAAnnoncer({ comptes = {}, reference }) {
  if (reference === null) return [];
  return Object.entries(comptes)
    .filter(([code, compte]) => compte > (reference[code] ?? 0))
    .map(([code]) => code);
}

/** Un code de récupération tel que la feuille et la découpe l'écrivent : sept groupes de quatre. */
const CODE_EN_CLAIR = /[0-9A-Z]{4}(?:-[0-9A-Z]{4}){6}/g;

/**
 * Un texte que la page peut écrire : tout code de récupération en clair y est MASQUÉ. Aucun message
 * du parcours n'en porte ; cette fonction garde qu'aucun n'en portera (revue de la PR #213,
 * constat 3).
 *
 * @param {string} texte
 */
export function texteSansCode(texte) {
  return String(texte ?? "").replace(CODE_EN_CLAIR, MESSAGES.codeMasque);
}

/**
 * Ce que la région vive dit d'une saisie de code, à chaque frappe : un compte, jamais les symboles.
 * Relire le code à voix haute à chaque frappe le ferait entendre à qui est à côté.
 *
 * @param {{ symbolesLus: number, envoyable: boolean, code: string | null }} etat
 */
export function annonceDeLaSaisie({ symbolesLus, envoyable, code }) {
  if (symbolesLus === 0) return "";
  if (envoyable) return MESSAGES.saisieComplete;
  if (code !== null) return MESSAGES.saisieFausse;
  return MESSAGES.saisieIncomplete(symbolesLus, SYMBOLES_DE_LA_FEUILLE);
}

/**
 * Les symboles d'un code tel que la feuille le montre : sept groupes de quatre. Le parcours ne
 * l'importe pas du module du code — `vm-derivation-recuperation.test.mjs` nomme ses importateurs,
 * et un de plus serait un endroit de plus où le code pourrait vivre ; l'épreuve du parcours relit
 * « sur 28 ».
 */
const SYMBOLES_DE_LA_FEUILLE = GROUPES * 4;

/**
 * Ce que la page dit des trois phases d'un démarrage ORDINAIRE ; « données » ne s'y produit pas. Le
 * téléchargement n'est dit que lorsque des octets viennent réellement du réseau (#348).
 */
const PHASES_D_UN_DEMARRAGE = Object.freeze({
  preparation: MESSAGES.phasePreparation,
  telechargement: MESSAGES.phaseTelechargement,
  demarrage: MESSAGES.phaseDemarrage,
});

/**
 * La PROGRESSION d'un démarrage, à partir de ce que la page a réellement observé : le temps écoulé et
 * les signes de vie envoyés par le coffre pendant le geste.
 *
 * @param {{ ecouleMs: number, signesDeVie: number, premier?: boolean, phase?: string | null }}
 *   observation `premier` : le premier démarrage annonce deux minutes, les suivants moins de trente
 *   secondes (#266 B2-6) ; `phase` : celle du dernier battement, dite quand elle est connue (#242, 4)
 */
export function progressionDuDemarrage({ ecouleMs, signesDeVie, premier = true, phase = null }) {
  const secondes = Math.max(0, Math.round(ecouleMs / 1000));
  const vie = signesDeVie > 0 ? MESSAGES.signesDeVie(signesDeVie) : MESSAGES.premierSigneDeVie;
  const etape = PHASES_D_UN_DEMARRAGE[phase] ?? "";
  return MESSAGES.demarrageEnCours(secondes, `${vie} ${etape}`.trim(), premier);
}
