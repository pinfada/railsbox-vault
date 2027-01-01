// L'INTERFACE de déverrouillage de la coquille de produit (#162, ADR 0029).
//
// C'est la moitié PAGE du geste : ce que l'utilisateur voit, ce qu'il tape, et ce qui part vers le
// Worker de confiance. Elle vit dans `src/coquille/` — donc publiée, donc partagée — plutôt que
// dans `public/main.mjs`, pour la raison qui gouverne déjà tout ce répertoire : ce qui est ici peut
// être MUTÉ et éprouvé sans démarrer un navigateur, et ce qui est dans la page ne le peut pas. Le
// DOM est le seul morceau que cette interface ne partage pas, et il est confiné aux fonctions qui
// le touchent nommément.
//
// ## Ce qu'elle ne fait JAMAIS
//
//  - **elle n'écrit le code nulle part.** Pas de presse-papiers, pas de stockage, pas de journal,
//    pas de champ caché. La feuille de récupération est affichée, et c'est tout : `SECURITY.md` dit
//    que l'impression sort par un chemin que le produit ne maîtrise pas, et la coquille ne le
//    promet pas ;
//  - **elle ne conserve pas la phrase après l'envoi.** Le champ est vidé, la variable relâchée. Ce
//    n'est PAS un effacement — « IMPOSSIBLE — effacer la phrase. C'est une `string` JavaScript :
//    immuable, copiée par le moteur, ramassée quand il le décide » (ADR 0021, décision 7). C'est
//    ce que le langage permet, ni plus, ni moins, et le dire ainsi est la moitié du travail ;
//  - **elle ne lit aucune version d'un stockage.** L'ancre est une SAISIE (ADR 0027, décision 3).
//    Une version rangée à côté du fichier qu'elle protège est ramenée en arrière par le même geste
//    que lui, et ne protège donc de rien ;
//  - **elle ne devine aucun moyen.** L'inventaire dit ce que le coffre porte ; un type qu'elle ne
//    sert pas est ANNONCÉ, jamais tenté.
//
// ## L'ORDRE, pour la passkey
//
// `navigator.credentials` n'existe pas dans un Worker (ADR 0021, décision 5) : la dérivation PRF a
// lieu ICI, et ce qui franchit le port est la `CryptoKey` NON EXTRACTIBLE. La sortie PRF brute ne
// quitte jamais cette page, et `enveloppePrivilegiee` refuse une clé extractible.

import {
  TEXTE_EN_COURS,
  TEXTE_OUVERTURE_EN_COURS,
  annonceDAttente,
  moteurProbable,
} from "./attente-annoncee.mjs";
import {
  AVERTISSEMENT_SANS_RECUPERATION,
  AVEU_SANS_ANCRE,
  REPLI_DU_REJEU,
  ancreOpposee,
  feuilleDeRecuperation,
  versionANoter,
} from "./feuille-de-recuperation.mjs";
import { REFUS_SANS_CODE } from "./conduites-du-parcours.mjs";
import { CODES_REFUS_COQUILLE, messageDeRefus } from "./refus-de-coquille.mjs";
import { moyensProposes } from "./moyens-de-deverrouillage.mjs";
import {
  CODE_PHRASE_FAIBLE,
  CONSEIL_DE_CHOIX_DE_PHRASE,
  evaluerPhrase,
  LONGUEUR_MINIMALE_PHRASE,
} from "./politique-de-phrase.mjs";
import { modifierEtAttendre } from "./modification-d-enveloppe.mjs";
import { etatDeLaSaisie } from "./saisie-du-code.mjs";
import { DERIVATION_ERROR_CODES } from "../vm/derivation/derivation-errors.mjs";
import { ENVELOPPE_ERROR_CODES } from "../vm/enveloppe/enveloppe-errors.mjs";
import { STORAGE_ERROR_CODES } from "../vm/storage-errors.mjs";

/**
 * Ce que la coquille dit d'un refus, par code. La table est CLOSE et courte : elle ne couvre que
 * les refus qu'un geste d'utilisateur peut provoquer, et tout autre code est rendu tel quel.
 *
 * Rendre un code inconnu tel quel plutôt que « une erreur est survenue » est une décision : un code
 * est cherchable, une phrase générique ne l'est pas, et l'utilisateur qui écrit à quelqu'un pour
 * demander de l'aide a alors quelque chose à citer.
 */
export const CONDUITES = Object.freeze({
  // Le CONTEXTE d'un refus ne franchit pas le port : `{ voisin, champ, taille }` reste dans la
  // coquille, et ce que l'utilisateur lit est la phrase écrite ici. Les trois refus de #181 y sont
  // entrés avec la revue de sécurité de la PR #184 (constat 7) : ce sont les plus probables d'un
  // coffre restauré, et ils tombaient jusque-là sur le message destiné à l'exploitant — celui qui
  // cite un numéro d'issue et le nom d'un fichier voisin.
  [ENVELOPPE_ERROR_CODES.cleRefusee]:
    "Ce moyen n'ouvre pas ce coffre. Le geste était bien formé — c'est l'enveloppe qui a tranché : " +
    "phrase inexacte, passkey d'un autre appareil, ou code d'un autre coffre. Rien n'a été modifié.",
  [ENVELOPPE_ERROR_CODES.rejeu]: REPLI_DU_REJEU,
  [CODES_REFUS_COQUILLE.enveloppeManquante]: messageDeRefus(
    CODES_REFUS_COQUILLE.enveloppeManquante,
  ),
  [ENVELOPPE_ERROR_CODES.absente]:
    "Ce coffre n'a pas d'enveloppe de clés : il n'a jamais été ouvert sur cet appareil, ou son " +
    "fichier de clés a disparu. Un code de récupération ne peut rien pour un coffre qui n'existe pas.",
  [DERIVATION_ERROR_CODES.codeMalRecopie]:
    "Le code a été mal recopié : sa somme de contrôle ne vérifie pas. Relisez la feuille. Ce n'est " +
    "pas le refus d'un code étranger.",
  [DERIVATION_ERROR_CODES.codeDejaRendu]:
    "Ce code a déjà été rendu une fois, et il ne l'est jamais deux. S'il n'a pas été noté, créez un " +
    "NOUVEAU moyen de récupération : l'ancien restera valable tant qu'il n'est pas révoqué.",
  [DERIVATION_ERROR_CODES.prfIndisponible]:
    "Cette passkey n'offre pas l'extension « prf » : elle ne peut pas dériver de clé. Un autre " +
    "authentificateur, ou un autre moyen.",
  [DERIVATION_ERROR_CODES.prfIgnoree]:
    "L'authentificateur a répondu, mais sans la sortie « prf » demandée. C'est distinct de " +
    "l'indisponibilité : la passkey existe, l'extension n'a pas été servie.",
  [DERIVATION_ERROR_CODES.annulee]:
    "Le geste a été annulé, ou personne n'a répondu à l'authentificateur. Rien n'est compté : " +
    "recommencer coûte exactement la même chose.",
  [DERIVATION_ERROR_CODES.typeInconnu]:
    "Cette coquille ne sait pas servir ce moyen de déverrouillage.",
  [STORAGE_ERROR_CODES.unsupported]:
    "Ce navigateur ne sait pas ouvrir un coffre : il n'offre pas l'accès synchrone au stockage privé " +
    "depuis un Worker. Rien n'a échoué — rien n'a pu être tenté. Essayez un autre navigateur ; la " +
    "matrice de compatibilité du dépôt dit lesquels le savent.",
  // Aucune absence n'est affirmée : le moteur dit lui-même transitoire le rejet qui l'a produit (#231).
  [STORAGE_ERROR_CODES.indeterminate]:
    "Le stockage du navigateur est inaccessible pour l'instant, cause non établie. Rien n'a été " +
    "tenté sur le coffre : le même geste, dans un instant, peut aboutir. Si cela dure, essayez une autre " +
    "fenêtre ou un autre navigateur.",
  [STORAGE_ERROR_CODES.volumeSansRacine]:
    "Ce coffre a été restauré, mais ce qui prouvait que son contenu vient bien de son archive n'est " +
    "plus là. Rien n'est perdu du côté de l'archive : restaurez-la à nouveau, puis ouvrez le coffre " +
    "sans autre geste entre les deux. Aucun octet n'a été lu.",
  [STORAGE_ERROR_CODES.engagementInvalide]:
    "Ce qui accompagne ce coffre ne correspond pas à son contenu : l'archive ou le coffre restauré a " +
    "été altéré. Ne réessayez pas avec les mêmes fichiers — restaurez depuis une archive à laquelle " +
    "vous faites confiance. Aucun octet n'a été lu.",
  [STORAGE_ERROR_CODES.creationNonConfirmee]:
    "L'installation de ce coffre n'a pas pu être confirmée : ce qui a été écrit sur cet appareil " +
    "n'est pas ce qui s'y trouve. Rien n'est déclaré installé ; recommencez l'installation.",
  [DERIVATION_ERROR_CODES.argon2Indisponible]:
    "Le calcul de la clé n'est pas disponible sur ce navigateur : l'artefact Argon2 n'a pas été " +
    "servi, ou WebAssembly est refusé par la politique de sécurité.",
});

/** Dit à qui tape avant que l'inventaire soit lu : aucune dérivation ne part sans paramètres. */
const TEXTE_PAS_ENCORE_LU =
  "Votre coffre n'a pas fini d'être lu : patientez un instant, puis recommencez.";

/** Ce que le champ de la phrase dit d'un coffre qui EXISTE : sa règle ne vaut qu'à la création. */
export const CONSEIL_DE_REOUVERTURE = "Saisissez la phrase utilisée lors de la création du coffre.";

/** Ce que l'utilisateur lit d'un refus : sa conduite s'il y en a une, son code sinon. */
export function conduiteDeRefus(code, message) {
  const conduite = CONDUITES[code];
  if (conduite !== undefined) return `${conduite} (${code})`;
  return `${message ?? "Le geste a été refusé."} (${code})`;
}

/**
 * L'ancre TELLE QU'ELLE EST SAISIE, et ce que la coquille en dit.
 *
 * Trois cas, trois phrases, et le troisième est celui qui compte : un champ vide n'est pas une
 * erreur, c'est un choix — et c'est le choix dont l'ADR 0027 exige qu'il soit AVOUÉ.
 *
 * @param {string} texte
 * @returns {{ version: number | null, valide: boolean, aveu: string }}
 */
export function ancreSaisie(texte) {
  const brut = String(texte ?? "").trim();
  if (brut === "") return { version: null, valide: true, aveu: AVEU_SANS_ANCRE };
  if (!/^\d{1,15}$/.test(brut) || Number(brut) < 1) {
    return {
      version: null,
      valide: false,
      aveu: REFUS_SANS_CODE.versionMalTapee.conduite,
    };
  }
  return { version: Number(brut), valide: true, aveu: ancreOpposee(Number(brut)) };
}

/**
 * MONTE l'interface dans un document, et rend les poignées dont la page a besoin.
 *
 * `demander` est la seule chose que cette interface sait faire du Worker : poser une question sur
 * le canal privilégié et attendre SA réponse. Elle ne connaît ni le port, ni le contrat, ni la
 * corrélation — `public/main.mjs` les tient, et c'est ce qui garde la frontière dans un seul
 * fichier.
 *
 * `surMesure` reçoit les trois instants du geste — `geste`, `annonce`, `ouverture` —, et c'est la
 * page qui en fait des durées. C'est la MESURE que l'ADR 0029 publie : ce qui compte n'est pas la
 * durée de la dérivation, connue depuis l'ADR 0021, mais l'écart entre le geste et l'ANNONCE. Une
 * annonce peinte après la dérivation ne serait pas une annonce.
 *
 * `portes` est la SEULE source de ce que le coffre contient (#265, ADR 0049, C2-1′) : `lirePublic()`
 * rend l'instantané normalisé de l'état (ou `null` quand la page ne sait pas), `identifiantDuVolume()`
 * la constante du coffre, `coffreOuvert(moyen)` dit l'ouverture au magasin de la révocation. Ce que
 * l'interface MONTRE de l'inventaire (`releve`, lignes d'état) n'est qu'un MIROIR, écrit par `refleter`
 * quand le magasin a accepté une lecture : elle ne le relit jamais pour décider.
 *
 * @param {{ document: Document, racine: Element, demander: Function, deriverPhrase: Function,
 *           deriverPasskey: Function, agent?: string, portes: object, surEtat?: Function,
 *           surMesure?: Function }} appel
 */
export function monterLInterface({
  document: doc,
  racine,
  demander,
  deriverPhrase,
  deriverPasskey,
  agent = "",
  portes,
  surEtat = () => {},
  surMesure = () => {},
  reessayer,
}) {
  const contexte = {
    noeuds: poignees(doc, racine),
    moteur: moteurProbable(agent),
    demander,
    deriverPhrase,
    deriverPasskey,
    portes,
    surEtat,
    surMesure,
    reessayer,
    /** Le RELEVÉ de l'interface : ce qu'elle a MONTRÉ, jamais ce qu'elle a lu. */
    releve: {
      moteur: moteurProbable(agent),
      moyensProposes: [],
      nombreDeCodes: 0,
      typesInconnus: [],
      attenteAnnoncee: null,
      codeRendu: false,
      versionExigee: null,
      dernierRefus: null,
      moyenDOuverture: null,
    },
  };

  brancherLesGestes(contexte);
  relireLAncre(contexte);
  relireLaSaisieDuCode(contexte);
  publier(contexte);
  return Object.freeze({
    refleter: (donnees, identifiantVolume) => refleter(contexte, donnees, identifiantVolume),
    releve: contexte.releve,
  });
}

/** Écrit un texte dans un nœud. La seule façon dont ce module touche le document. */
function dire(noeud, texte) {
  noeud.textContent = texte;
}

/** Publie le relevé de l'interface. Il ne porte que des booléens, des nombres et des noms. */
function publier({ noeuds, releve }) {
  noeuds.releve.textContent = JSON.stringify(releve, null, 2);
}

/** Inscrit les gestes de l'utilisateur. Chacun délègue à une fonction NOMMÉE, jamais à un corps. */
function brancherLesGestes(contexte) {
  const { noeuds } = contexte;
  noeuds.ancre.addEventListener("input", () => relireLAncre(contexte));
  noeuds.code.addEventListener("input", () => relireLaSaisieDuCode(contexte));
  noeuds.phrase.addEventListener("input", () => relireLaPhrase(contexte));
  noeuds.ouvrirParPhrase.addEventListener("click", () => ouvrirParLaPhrase(contexte));
  noeuds.ouvrirParCode.addEventListener("click", () => ouvrirParLeCode(contexte));
  noeuds.ouvrirParPasskey.addEventListener("click", () => ouvrirParLaPasskey(contexte));
  noeuds.creerRecuperation.addEventListener("click", () => creerLaFeuille(contexte));
  noeuds.reessayer.addEventListener("click", () => reessayerLeStockage(contexte));
}

/**
 * « Réessayer » (#231) : relance la sonde du stockage puis l'INVENTAIRE, sans recharger la page. Rien
 * n'est choisi ni dérivé avant que l'inventaire ait été relu : c'est lui, et lui seul, qui dit ce que le
 * coffre de cet appareil porte, et donc ce qu'il faut proposer.
 */
async function reessayerLeStockage(contexte) {
  try {
    await contexte.reessayer();
  } catch (erreur) {
    montrerLeRefus(contexte, erreur);
  }
}

/**
 * L'inventaire de dérivation : ce que `deriverPhrase` et `deriverPasskey` lisent d'un coffre, fait de
 * l'instantané NORMALISÉ de l'état — jamais d'un miroir. `null` tant que la page ne sait rien.
 */
function inventaireDeDerivation(contexte) {
  const donnees = contexte.portes.lirePublic();
  if (donnees === null) return null;
  return {
    present: donnees.present,
    refus: donnees.refus,
    versionEnveloppe: donnees.versionEnveloppe,
    identifiantVolume: contexte.portes.identifiantDuVolume(),
    emplacements: donnees.parametres.map((e) => ({
      typeKek: e.typeKek,
      identifiantEmplacement: e.identifiantEmplacement,
      parametresHex: e.parametresHex,
    })),
  };
}

/**
 * Le message d'un code de refus de la coquille : le magasin ne propage jamais le MESSAGE du Worker (N3),
 * la page lit donc celui que sa propre table associe au code.
 */
function messageDuCode(code) {
  try {
    return messageDeRefus(code);
  } catch {
    return null;
  }
}

/**
 * Redit ce que le coffre porte — un MIROIR de diagnostic, écrit quand le magasin a ACCEPTÉ une lecture
 * courante (effet `publier`). Il ne sert à aucune décision : `ouvrirPar` relit les portes.
 */
function refleter(contexte, donnees, identifiantVolume) {
  const { noeuds, releve } = contexte;
  const inventaire = inventaireDeDerivation(contexte);
  void identifiantVolume;
  relireLaPhrase(contexte);
  const propose = moyensProposes(inventaire);
  releve.moyensProposes = propose.moyens.map((moyen) => moyen.nom);
  // Le COMPTE des feuilles, et non « il y en a » : l'écran du code l'annonce (#214).
  releve.nombreDeCodes = propose.nombreDeCodes;
  releve.typesInconnus = propose.inconnus.map((inconnu) => inconnu.typeKek);
  // Un coffre ANTÉRIEUR ou une restauration COUPÉE (#207, ADR 0039) : le Worker le dit dès
  // l'inventaire, et l'interface le montre avant que quiconque ne tape une phrase.
  const refus = donnees.public.refus;
  if (refus !== null) {
    releve.dernierRefus = refus.code;
    // Un inventaire INCONNU n'est pas un coffre refusé, et encore moins un coffre absent (#231).
    dire(
      noeuds.moyens,
      refus.code === STORAGE_ERROR_CODES.indeterminate
        ? "Le stockage du navigateur est inaccessible pour l'instant, cause non établie. Rien n'est proposé tant qu'il ne répond pas : réessayez."
        : "Ce coffre ne peut pas être ouvert par cette coquille.",
    );
    dire(noeuds.refus, conduiteDeRefus(refus.code, messageDuCode(refus.code)));
    return publier(contexte);
  }
  // La REPRISE (#231) : un inventaire lu efface l'inconnu qui l'a précédé — son refus typé comme son
  // texte —, sans quoi l'écran resterait celui d'un stockage qui ne répond plus.
  if (releve.dernierRefus === STORAGE_ERROR_CODES.indeterminate) {
    releve.dernierRefus = null;
    dire(noeuds.refus, "");
  }
  dire(
    noeuds.moyens,
    inventaire.present
      ? `Ce coffre s'ouvre par : ${propose.moyens.map((moyen) => moyen.libelle).join(", ")} (version d'enveloppe ${propose.versionEnveloppe}).`
      : "Aucun coffre sur cet appareil. Le premier déverrouillage en CRÉE un, sous le moyen que vous présentez.",
  );
  dire(noeuds.avertissement, propose.avertissement ?? "");
  // L'avertissement de `recovery: null`, montré là où la coquille le peut : dès qu'un coffre ouvert
  // n'a AUCUN moyen de récupération (ADR 0027, limite 6 ; ADR 0029, décision 4).
  dire(
    noeuds.sansRecuperation,
    inventaire.present && propose.nombreDeCodes === 0 ? AVERTISSEMENT_SANS_RECUPERATION : "",
  );
  publier(contexte);
}

/** Relit l'ancre de version à chaque frappe, et affiche ce qu'elle promet — ou son AVEU. */
function relireLAncre(contexte) {
  const lue = ancreSaisie(contexte.noeuds.ancre.value);
  contexte.releve.versionExigee = lue.version;
  dire(contexte.noeuds.aveu, lue.aveu);
  publier(contexte);
  return lue;
}

/** Relit la saisie du code à chaque frappe : découpe, verdict, et l'état du bouton. */
function relireLaSaisieDuCode(contexte) {
  const etat = etatDeLaSaisie(contexte.noeuds.code.value);
  dire(contexte.noeuds.codeDecoupe, etat.decoupe);
  dire(contexte.noeuds.codeVerdict, etat.message);
  // Le bouton est fermé tant que la somme ne vérifie pas : le Worker ne voit JAMAIS un code mal
  // recopié, et l'utilisateur n'attend pas une dérivation pour apprendre qu'il a mal lu un « 5 ».
  contexte.noeuds.ouvrirParCode.disabled = !etat.envoyable;
  return etat;
}

/**
 * Le geste commun aux trois moyens : annoncer, dériver, ouvrir, dire.
 *
 * L'annonce est faite AVANT l'appel, et le fil est rendu au moteur avant que la dérivation ne le
 * prenne : sans cela, elle serait peinte APRÈS le calcul, c'est-à-dire au moment exact où elle ne
 * sert plus à rien. C'est la seule ligne de ce module dont l'ORDRE soit le sujet, et les deux
 * mesures que la page publie la bornent.
 */
async function ouvrirPar(contexte, moyen, corps, avantEnvoi = null) {
  const { noeuds, releve, surMesure } = contexte;
  const lue = relireLAncre(contexte);
  if (!lue.valide) return dire(noeuds.refus, lue.aveu);
  // Rien n'est dérivé pour un coffre que l'inventaire a déjà refusé : aucune attente pour rien.
  const inventaire = inventaireDeDerivation(contexte);
  if (inventaire === null) return refuserSansInventaire(contexte);
  if (inventaire.refus) return montrerLeRefus(contexte, inventaire.refus);
  dire(noeuds.refus, "");
  surMesure("geste");
  const annonce = annonceDAttente({ moyen, moteur: contexte.moteur });
  releve.attenteAnnoncee = annonce === null ? null : annonce.attenteMs;
  // Un moyen sans attente annoncée (le code) dit tout de même que l'ouverture court (#266 B2-5).
  dire(
    noeuds.attente,
    annonce === null ? TEXTE_OUVERTURE_EN_COURS : `${annonce.texte}\n${TEXTE_EN_COURS}`,
  );
  publier(contexte);
  await peindre();
  surMesure("annonce");
  try {
    // Le geste PRÉPARATOIRE — la dérivation d'une phrase — a lieu ICI, après l'annonce et avant
    // l'envoi : c'est ce qui laisse l'annonce à l'écran pendant tout le calcul.
    const charge = avantEnvoi === null ? corps : await avantEnvoi(corps);
    const reponse = await contexte.demander("deverrouiller", {
      moyen,
      versionMinimale: lue.version,
      ...charge,
    });
    dire(noeuds.attente, "");
    releve.dernierRefus = null;
    // Le moyen de la séance : la révocation le garde et retire les autres, et la page le dit (#244).
    releve.moyenDOuverture = moyen;
    surMesure("ouverture");
    // L'ouverture est DITE au magasin : il relit l'inventaire (une ouverture peut migrer la page
    // d'enveloppe) et ne publie rien avant d'avoir accepté cette lecture.
    contexte.portes.coffreOuvert(moyen);
    contexte.surEtat(reponse);
    dire(noeuds.etat, messageDOuverture(reponse));
  } catch (erreur) {
    dire(noeuds.attente, "");
    montrerLeRefus(contexte, erreur);
  }
}

/**
 * Ce que l'utilisateur lit après une ouverture réussie — et, s'il y a lieu, ce qu'il doit RE-NOTER.
 *
 * Une migration de page d'enveloppe avance le compteur de version d'UNE unité, et ce cran n'est le
 * fait d'aucun geste de l'utilisateur : il n'a ni ajouté, ni remplacé, ni révoqué de clé. L'ancre
 * qu'il a notée avant la migration — la seule qu'un porteur de page v1 puisse tenir — ne détecte
 * donc plus l'effacement de la page v2 par un adversaire qui sait écrire dans l'OPFS, et le produit
 * remigre à chaque ouverture sans que l'ancre ne bronche (revue de sécurité de la PR #187,
 * constat 5).
 *
 * Ce n'est pas une perte de volume, et la page v1 conservée reste ce qui rend la migration sûre
 * sous coupure. Ce qui manquait est l'AVEU, et il se fait ici : la conduite est de re-noter la
 * version affichée après la première ouverture qui migre.
 */
export function messageDOuverture(reponse) {
  const version = `Coffre ouvert (version d'enveloppe ${reponse.versionEnveloppe}).`;
  return reponse.enveloppeMigree === true
    ? `${version} L'enveloppe a été mise à jour au format v2 : RE-NOTEZ cette version — celle que vous aviez notée ne vaut plus.`
    : version;
}

/**
 * La page ne sait pas ce que le coffre contient (lecture en cours, ou en échec) : aucune dérivation ne
 * part. Un Worker MORT le dit par son refus typé — c'est lui, la cause —, sinon la page dit d'attendre.
 */
async function refuserSansInventaire(contexte) {
  try {
    await contexte.demander("etat", {});
  } catch (erreur) {
    return montrerLeRefus(contexte, erreur);
  }
  dire(contexte.noeuds.refus, TEXTE_PAS_ENCORE_LU);
}

/** Rend un refus à l'utilisateur, sous sa conduite et son code. Un seul endroit, un seul format. */
function montrerLeRefus(contexte, erreur) {
  contexte.releve.dernierRefus = erreur?.code ?? null;
  dire(contexte.noeuds.refus, conduiteDeRefus(erreur?.code ?? null, erreur?.message));
  publier(contexte);
}

/**
 * Ouvre par la PHRASE.
 *
 * Le champ est vidé AVANT l'appel : ce qui part est la valeur déjà lue, et le DOM ne porte plus le
 * secret pendant les deux secondes de la dérivation — c'est-à-dire pendant tout le temps où
 * quelqu'un regarderait par-dessus l'épaule (ADR 0029, limite 1).
 */
function relireLaPhrase(contexte) {
  const { noeuds } = contexte;
  // Tant que la page ne sait pas, elle parle comme à une création : la règle la plus stricte. Un coffre
  // dont l'inventaire est INCONNU (stockage inaccessible, #231) n'est pas une création : aucune règle de
  // création ne s'applique à qui possède peut-être un coffre.
  const donnees = contexte.portes.lirePublic();
  const creation =
    donnees?.present !== true && donnees?.refus?.code !== STORAGE_ERROR_CODES.indeterminate;
  noeuds.phrase.required = true;
  // `minLength` compte en UNITÉS UTF-16 (la plateforme DOM), `evaluerPhrase` en POINTS DE CODE (la
  // notion humaine, ADR implicite de `politique-de-phrase.mjs`) : un caractère astral (emoji,
  // certains sinogrammes) vaut deux unités UTF-16 pour un seul point de code, donc la longueur
  // UTF-16 d'une chaîne est TOUJOURS ≥ sa longueur en points de code. Poser le même seuil aux deux
  // garantit que l'attribut, mesuré dans sa propre unité, n'est jamais PLUS restrictif que la
  // politique : il ne peut jamais refuser (via la validation native) une phrase que
  // `evaluerPhrase` admet. Il peut à l'inverse admettre une phrase que la politique refuse encore
  // (des caractères astraux en nombre insuffisant) — sans conséquence, puisque `evaluerPhrase` est
  // la seule source de vérité qui gouverne réellement la création (voir `relireLaPhrase` plus bas
  // et `exigerPhraseDeCreation`). L'attribut n'est donc qu'un PRÉ-FILTRE d'ergonomie native.
  noeuds.phrase.minLength = creation ? LONGUEUR_MINIMALE_PHRASE : 1;
  noeuds.phrase.autocomplete = creation ? "new-password" : "current-password";
  const verdict = evaluerPhrase(noeuds.phrase.value);
  // Le constat varie avec la saisie, le conseil non : l'un se pose en direct, l'autre une fois (B2-4).
  dire(noeuds.phraseConseil, creation ? verdict.constat : CONSEIL_DE_REOUVERTURE);
  dire(noeuds.phraseAide, creation ? CONSEIL_DE_CHOIX_DE_PHRASE : "");
  return !creation || verdict.admise;
}

async function ouvrirParLaPhrase(contexte) {
  // Un inventaire refusé ou INCONNU : aucune phrase n'est jugée, aucune dérivation ne part (#231). La
  // politique de phrase de CRÉATION ne s'applique qu'à un coffre dont l'inventaire dit qu'il n'existe pas.
  const refusee = contexte.portes.lirePublic()?.refus ?? null;
  if (refusee !== null) return montrerLeRefus(contexte, refusee);
  if (!relireLaPhrase(contexte)) {
    // Le refus porte son CODE, comme tout autre : le parcours lui donne sa conduite (#240), au lieu
    // de la phrase générique qu'un refus sans code reçoit.
    const { message } = evaluerPhrase(contexte.noeuds.phrase.value);
    dire(contexte.noeuds.refus, conduiteDeRefus(CODE_PHRASE_FAIBLE, message));
    return;
  }
  const phrase = contexte.noeuds.phrase.value;
  contexte.noeuds.phrase.value = "";
  relireLaPhrase(contexte);
  // La phrase est dérivée dans un Worker DÉDIÉ, et ce qui part vers le Worker de confiance est la
  // `CryptoKey` non extractible — exactement ce que la passkey lui envoie déjà (ADR 0029, déc. 5).
  await ouvrirPar(contexte, "phrase", { phrase }, (corps) =>
    deriverAvant(contexte, corps, () =>
      contexte.deriverPhrase({ inventaire: inventaireDeDerivation(contexte), phrase }),
    ),
  );
}

/**
 * Dérive AVANT d'envoyer, en gardant l'annonce d'attente à l'écran pendant le calcul.
 *
 * C'est ici que l'attente annoncée sert vraiment : le calcul a lieu dans un autre fil, la page reste
 * vivante, et le paragraphe d'annonce est peint depuis le début du geste jusqu'à son terme.
 */
async function deriverAvant(contexte, corps, deriver) {
  const derive = await deriver();
  void contexte;
  // La phrase ne repart PAS vers le Worker de confiance : elle a servi, elle reste ici, et ce qui
  // franchit le port privilégié est le handle opaque et les paramètres publics.
  const { phrase: _phrase, ...reste } = corps;
  void _phrase;
  return { ...reste, ...derive };
}

/** Ouvre par le CODE, une fois seulement que la somme de contrôle a vérifié. */
async function ouvrirParLeCode(contexte) {
  const etat = relireLaSaisieDuCode(contexte);
  if (!etat.envoyable) return;
  const code = contexte.noeuds.code.value;
  contexte.noeuds.code.value = "";
  relireLaSaisieDuCode(contexte);
  await ouvrirPar(contexte, "recuperation", { code });
}

/** Ouvre par la PASSKEY : la dérivation a lieu dans la page, et seule la CryptoKey en repart. */
async function ouvrirParLaPasskey(contexte) {
  const lue = relireLAncre(contexte);
  if (!lue.valide) return dire(contexte.noeuds.refus, lue.aveu);
  const inventaire = inventaireDeDerivation(contexte);
  if (inventaire === null) return refuserSansInventaire(contexte);
  if (inventaire.refus) return montrerLeRefus(contexte, inventaire.refus);
  dire(contexte.noeuds.refus, "");
  try {
    const derive = await contexte.deriverPasskey({ inventaire });
    await ouvrirPar(contexte, "webauthn-prf", derive);
  } catch (erreur) {
    montrerLeRefus(contexte, erreur);
  }
}

/**
 * Crée le moyen de récupération, et affiche la FEUILLE.
 *
 * Le code est écrit dans le DOM, et NULLE PART ailleurs. Il n'entre ni dans le relevé, ni dans un
 * journal, ni dans le presse-papiers : `releve.codeRendu` est un BOOLÉEN.
 */
async function creerLaFeuille(contexte) {
  const { noeuds, releve } = contexte;
  dire(noeuds.refus, "");
  // Créer un moyen de récupération ÉCRIT l'enveloppe : le geste passe par `modifier` (C2-3) — pré-vol,
  // confirmation de révocation oubliée, inventaire relu après l'issue, même si elle est un refus.
  const lance = modifierEtAttendre(contexte.portes.modifier, () =>
    contexte.demander("creerRecuperation", {}),
  );
  // Refusé (modification en cours, envoi en vol, affichage non protégé) : la porte a dit pourquoi.
  if (!lance.accepte) return;
  const { rendu, erreur } = await lance.issue;
  if (erreur !== null) return montrerLeRefus(contexte, erreur);
  const feuille = feuilleDeRecuperation({
    code: rendu.code,
    version: rendu.versionEnveloppe,
  });
  dire(noeuds.feuilleCode, feuille.decoupe);
  dire(noeuds.feuilleVersion, `Version d'enveloppe : ${feuille.version}`);
  dire(noeuds.feuilleConsigne, feuille.consigne);
  dire(
    noeuds.versionANoter,
    versionANoter({ version: feuille.version, geste: "Moyen de récupération créé" }),
  );
  releve.codeRendu = true;
  publier(contexte);
}

/** Rend la main au moteur pour qu'il PEIGNE l'annonce avant que la dérivation ne le bloque. */
function peindre() {
  return new Promise((rendre) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => rendre());
    else setTimeout(rendre, 0);
  });
}

/** Les nœuds que l'interface touche, relevés une fois. Un nœud manquant est une erreur ici. */
function poignees(doc, racine) {
  const trouver = (identifiant) => {
    const noeud = racine.querySelector(`#${identifiant}`);
    if (noeud === null) {
      throw new Error(`L'interface de déverrouillage exige le nœud « ${identifiant} ».`);
    }
    return noeud;
  };
  void doc;
  return {
    moyens: trouver("deverrouillage-moyens"),
    avertissement: trouver("deverrouillage-avertissement"),
    sansRecuperation: trouver("deverrouillage-sans-recuperation"),
    attente: trouver("deverrouillage-attente"),
    refus: trouver("deverrouillage-refus"),
    etat: trouver("deverrouillage-etat"),
    releve: trouver("deverrouillage-releve"),
    ancre: trouver("ancre-version"),
    aveu: trouver("ancre-aveu"),
    phrase: trouver("saisie-phrase"),
    phraseConseil: trouver("phrase-conseil"),
    phraseAide: trouver("phrase-aide"),
    ouvrirParPhrase: trouver("ouvrir-par-phrase"),
    ouvrirParPasskey: trouver("ouvrir-par-passkey"),
    code: trouver("saisie-code"),
    codeDecoupe: trouver("code-decoupe"),
    codeVerdict: trouver("code-verdict"),
    ouvrirParCode: trouver("ouvrir-par-code"),
    creerRecuperation: trouver("creer-recuperation"),
    reessayer: trouver("reessayer-le-stockage"),
    feuilleCode: trouver("feuille-code"),
    feuilleVersion: trouver("feuille-version"),
    feuilleConsigne: trouver("feuille-consigne"),
    versionANoter: trouver("version-a-noter"),
  };
}
