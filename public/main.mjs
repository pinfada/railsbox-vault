// La COQUILLE DE PRODUIT (#161, ADR 0028).
//
// Elle détient le Worker de confiance et le canal privilégié qui y mène, encadre le document
// applicatif sur l'origine distincte de l'ADR 0002, et ne lui accorde qu'un `MessagePort` transféré
// une fois, après vérification de l'ordre, du type, de l'origine et de la fenêtre émettrice.
//
// Elle est NEUVE. La structure vient du banc du spike #35 — canal privilégié avant tout document,
// port transféré, vérification triple —, le contrat n'en vient pas : l'ADR 0002 réserve nommément à
// #24 la forme des messages, la liste d'admission, le protocole du canal privilégié, la stratégie de
// reprise, les cookies et la géométrie OPFS. Le banc reste vivant et inchangé ; il demeure le témoin
// des quatre topologies (`tests/browser/origin-topology.spec.mjs`).
//
// ## Ce fichier ASSEMBLE, il ne décide rien (#175)
//
// Jusqu'à #175, ce fichier portait à lui seul le canal privilégié, la frontière applicative, le
// cycle de démarrage et le verrouillage — 1 022 lignes sans aucun cliquet de taille sur `public/`.
// Il est désormais scindé en quatre modules de BRANCHEMENT, un par sujet, sous `public/coquille/` :
//
//  - `canal-de-confiance.mjs` — le Worker de confiance et le canal privilégié qui y mène ;
//  - `frontiere-applicative.mjs` — le cadre, le port restreint accordé à l'application, les refus ;
//  - `cycle-de-la-page.mjs` — le déroulé des huit étapes, la mort du Worker, le bouton « Rouvrir » ;
//  - `verrouillage-et-fins-d-onglet.mjs` — la surveillance d'inactivité et les quatre fins d'onglet.
//
// Ces quatre modules NE S'IMPORTENT PAS entre eux : ils ne se parlent que par le RELEVÉ public
// (`rapport`, partagé par référence) et par le petit pont de fonctions que CE fichier assemble ci-
// dessous, au fur et à mesure que chaque module existe. Les DÉCISIONS — refus, conduite après une
// mort ou un verrouillage, forme des messages — restent entièrement dans `src/coquille/`, qui n'a
// pas bougé : scinder la page ne déplace aucune décision, elle déplace seulement où le branchement
// est écrit.
//
// ## L'ordre, qui n'est pas une convention
//
// 1. la coquille refuse de s'exécuter encadrée ;
// 2. l'écouteur de `window` est inscrit à l'évaluation du module, avant que quoi que ce soit puisse
//    poster ;
// 3. le Worker de confiance est créé et le canal privilégié établi ;
// 4. ALORS SEULEMENT le cadre applicatif est créé.
//
// Ce n'est pas un ordre déclaré : une annonce reçue avant l'étape 3 est refusée par
// `VAULT_COQUILLE_CANAL_ABSENT`, et `evaluerAnnonce` contrôle cette condition la première.
//
// ## Le DÉVERROUILLAGE est un geste de l'utilisateur (#162, ADR 0029)
//
// Ce que la page fait : elle monte l'interface de `src/coquille/interface-de-deverrouillage.mjs`,
// dérive la passkey — `navigator.credentials` n'existe que dans un document (ADR 0021, décision 5)
// —, et courtie le canal privilégié. Elle ne détient aucune clé de volume, n'ouvre aucune enveloppe,
// et n'obtient aucun handle. Aucun des quatre modules de branchement n'en détient davantage.
//
// ## Aucun cookie
//
// La coquille n'écrit jamais `document.cookie`, et rien de ce qu'elle sert ne pose `Set-Cookie`
// (`tests/browser/coquille-frontiere.spec.mjs`).

import { GESTES_ADMIS } from "/src/coquille/admission-applicative.mjs";
import { ETATS_DU_VOLUME } from "/src/coquille/etat-de-la-coquille.mjs";
import { creerLeRepereDeNaissance } from "/src/coquille/repere-de-naissance.mjs";
import { creerCanalDeConfiance } from "./coquille/canal-de-confiance.mjs";
import { creerFrontiereApplicative } from "./coquille/frontiere-applicative.mjs";
import { creerVerrouillageEtFinsDOnglet } from "./coquille/verrouillage-et-fins-d-onglet.mjs";
import { creerCycle } from "./coquille/cycle-de-la-page.mjs";
import { creerParcoursDeLaPage } from "./coquille/parcours-de-la-page.mjs";
import { creerLaReserve } from "./coquille/reserve-de-la-page.mjs";
import { creerLaRevocationDeLaPage } from "./coquille/revocation-de-la-page.mjs";
import { creerLeTelechargementAnticipe } from "./coquille/telechargement-anticipe-de-la-page.mjs";

const parametres = new URL(location.href).searchParams;
const noeudEtat = document.querySelector("#coquille-etat");
const noeudRapport = document.querySelector("#coquille-rapport");
const emplacementDuCadre = document.querySelector("#cadre-applicatif");

/** Le relevé public de la coquille. Il ne porte aucune donnée du volume. */
const rapport = {
  origineCoquille: location.origin,
  origineApplicative: null,
  canalPrivilegie: "absent",
  cadreApplicatif: "non-cree",
  portOctroye: false,
  /** L'adresse applicative répond-elle (#640) ? `null` sans cadre ; sinon `presence-du-courtier.mjs`. */
  courtier: null,
  // Le JOURNAL des étapes, dans l'ordre où elles ont eu lieu. Il rend l'ordre du cycle de vie
  // OBSERVABLE plutôt que promis : l'épreuve lit une suite, pas une affirmation.
  journal: [],
  gestesAdmis: GESTES_ADMIS.map(({ type }) => type),
  // Le CYCLE DE VIE assemblé (#163, ADR 0030) : les huit étapes de `docs/architecture.md`, chacune
  // conclue avec son issue et son horodatage.
  cycle: [],
  /** Ce que ce moteur sait faire, mesuré DANS ce document et sous la CSP servie. */
  capacites: null,
  /** Ce que la coquille a constaté de l'exclusivité du volume, avant tout document applicatif. */
  exclusivite: null,
  /** Ce que la mort du Worker de confiance a fait constater, quand elle a eu lieu. */
  workerMort: null,
  /**
   * Ce que le VERROUILLAGE a fait, quand il a eu lieu (#169, ADR 0031). Publié AVANT le
   * rechargement, et c'est la seule fenêtre où il existe.
   */
  verrouillage: null,
  /** Ce que le démarrage de l'application a rendu. Ni octet du volume, ni clé, ni handle. */
  application: null,
  /** Ce que la fermeture propre a rendu : le compte rendu de capture, et rien de l'instantané. */
  fermeture: null,
  /**
   * Ce que le RELAIS HTTP a fait (#192, ADR 0038). Quatre COMPTES, et pas un octet de ce qui a
   * transité : la coquille courtise le trafic de l'application, elle ne le lit pas. `octetsRendus`
   * mesure le base64 rendu au cadre — c'est ce que la frontière a réellement fait franchir, et donc
   * ce que `docs/quality-attributes.md` publie.
   */
  relais: { demandees: 0, servies: 0, abandonnees: 0, octetsRendus: 0 },
  // Les refus sont COMPTÉS par code, jamais recopiés (revue de la PR #166).
  refusDAnnonce: {},
  refusDeRequete: {},
  annoncesRefusees: 0,
  requetesRefusees: 0,
  /**
   * La RÉSERVE du Service Worker de la coquille (#299, ADR 0048) : `null` dans le dépôt vivant ; dans
   * l'arbre publié, la séquence de la page, l'état de fraîcheur, la cause d'une révocation connue et le
   * refus du portail (code et cause). Ni clé, ni octet du volume.
   */
  reserve: null,
  etat: ETATS_DU_VOLUME.demarrage,
  barrieres: 0,
  /**
   * Ce que le Worker de confiance a CONSTATÉ de la feuille de récupération (#239) : un code encore
   * présent a ouvert ce coffre sur cet appareil. Garde des étapes 4 à 9 du parcours ; un booléen.
   */
  feuilleEprouvee: false,
  /** La taille que fera une sauvegarde, en octets, dite avant le geste (#269) ; `null` si inconnue. */
  tailleDeSauvegarde: null,
  /** Identité vérifiée (ou refus) d'une distribution signée à la création du coffre (#347). */
  distributionCreation: null,
  // Ce que l'assemblage COÛTE, en millisecondes depuis l'évaluation de ce module.
  mesures: {
    canalPrivilegieMs: null,
    /** Délai entre le GESTE de l'utilisateur et l'ANNONCE peinte. Il doit être petit. */
    annonceApresLeGesteMs: null,
    /** Délai entre le même geste et l'ouverture du coffre. C'est ce que l'annonce prépare. */
    deverrouillageMs: null,
    /** Délai entre le GESTE de verrouillage et l'instant où le coffre est `verrouille`. */
    verrouillageMs: null,
    cadreApplicatifMs: null,
    /**
     * Le BATTEMENT du Worker de confiance, vu de cette page (#192, correction I1).
     *
     * La borne de mort par SILENCE rend le même verdict que le Worker se soit tu ou que cette
     * page ne l'ait pas entendu. Ces cinq nombres séparent les deux : un rang qui avance avec un
     * retard qui enfle dit que ce fil-ci est affamé ; un rang qui cesse d'avancer dit l'inverse.
     */
    battements: {
      recus: 0,
      dernierRang: null,
      manques: 0,
      dernierRetardMs: null,
      pireRetardMs: 0,
      dernierRecuMs: null,
      /**
       * Le plus long INTERVALLE entre deux battements consécutifs, sur l'horloge du WORKER. C'est
       * lui qui a nommé la cause de I1 : une boucle d'installation qui ne rendait jamais la main
       * taisait le battement plus de trente secondes, sans qu'aucun rang ne manque.
       */
      pireEcartMs: 0,
      dernierInstantMs: null,
      /** La phase du démarrage que le dernier battement portait (QA de #249, Q2), ou `null`. */
      phase: null,
    },
    /** Ce que le CANAL de relais a porté : posté vers le Worker, revenu de lui. */
    relaisCanal: { postees: 0, revenues: 0 },
    /** Le geste dont l'attente a expiré par SILENCE, s'il y en a eu un : son type et ses durées. */
    silence: null,
  },
};

/** Origine des mesures : l'évaluation de ce module, c'est-à-dire le premier instant de la coquille. */
const depart = performance.now();

/** @param {string} nom */
function mesurer(nom) {
  rapport.mesures[nom] = Math.round((performance.now() - depart) * 10) / 10;
}

function publier() {
  noeudRapport.textContent = JSON.stringify(rapport, null, 2);
}

/** @param {string} etat @param {string} texte */
function terminer(etat, texte) {
  document.documentElement.dataset.coquille = etat;
  noeudEtat.textContent = texte;
  publier();
}

// --- Étape 1 : la coquille refuse d'être encadrée -------------------------------------------------

// `frame-ancestors 'none'` le dit déjà au navigateur, et c'est la vraie défense. Celle-ci existe
// pour le cas où la coquille serait servie sans sa CSP.
const encadree = window.top !== window.self;

// --- L'ASSEMBLAGE : chaque module de branchement existe, puis rejoint le pont ---------------------
//
// Le PONT ne porte que des fonctions, jamais une donnée du volume : c'est le fil qui permet à un
// module de branchement d'appeler une opération d'un autre, sans que l'un importe l'autre. Chaque
// clé n'est lue qu'après que le module qu'elle nomme a rejoint le pont — la lecture est toujours
// PARESSEUSE (une fermeture, jamais une valeur capturée), et aucun module n'appelle le pont pendant
// sa propre construction : seuls des gestes plus tardifs (un message, un geste de l'utilisateur, une
// fin d'onglet) le font.
const pont = {};

// À qui est le `sessionStorage` de cet onglet (#603, ADR 0069) : la frontière et le cycle le demandent.
pont.repere = creerLeRepereDeNaissance({
  ouvrirLaRacine: () => navigator.storage.getDirectory(),
  session: () => sessionStorage,
  tirer: () => crypto.randomUUID(),
});

// Étape 2 : l'écouteur de `window`, avant que quoi que ce soit puisse poster.
pont.frontiere = creerFrontiereApplicative({ rapport, publier, mesurer, emplacementDuCadre, pont });

// Étape 3 : la RÉSERVE (#299, ADR 0048), puis le canal privilégié, avant tout document applicatif. Dans
// l'arbre publié, le Worker de confiance n'est créé que par le PORTAIL : aucun Worker et aucune clé sans une
// réserve présente, complète, intacte, de la séquence de la page, et non révoquée. Le portail refuse ou
// recharge : `null`, et la page s'arrête là, en le disant.
const reserve = creerLaReserve({
  rapport,
  publier,
  terminer,
  creerLeCanal: () => creerCanalDeConfiance({ rapport, publier, pont }),
});
pont.canal = await reserve.ouvrir();

if (pont.canal !== null) {
  // La RÉVOCATION D'URGENCE (#265, ADR 0049) : l'état de ce document, le rendeur unique de ce que la page
  // affirme du coffre, les gestes. Elle précède le verrouillage, le cycle et le parcours, qui lisent ses portes.
  pont.revocation = creerLaRevocationDeLaPage({ rapport, publier, pont });

  // Le verrouillage et les fins d'onglet, branchés dès que le Worker existe.
  pont.verrouillage = creerVerrouillageEtFinsDOnglet({ rapport, publier, terminer, pont });

  // Le cycle, qui orchestre les trois autres et conclut les huit étapes.
  pont.cycle = creerCycle({
    rapport,
    publier,
    mesurer,
    terminer,
    depart,
    encadree,
    parametres,
    pont,
  });

  // Le PARCOURS GUIDÉ (#193, ADR 0040) : il lit les relevés publiés et montre l'écran courant. Il est
  // monté AVANT le démarrage pour observer chaque relevé depuis le premier. Il ne rejoint le pont que par
  // les quelques gestes que le magasin de la révocation lui demande (noter l'indice, terminer, revenir).
  pont.parcours = creerParcoursDeLaPage({
    document,
    location,
    history,
    navigateur: navigator,
    revocation: pont.revocation,
    // Le TÉLÉCHARGEMENT ANTICIPÉ (#348) : la progression lue, les artefacts du premier démarrage sont
    // rangés au magasin pendant les étapes 1 à 3, derrière le portail de la réserve comme le reste.
    surLaProgression: creerLeTelechargementAnticipe({
      rapport,
      publier,
      navigateur: navigator,
      vueComplete: parametres.get("vue") === "complete",
    }),
  });

  pont.cycle.demarrer();
}
