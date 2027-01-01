// Le CONTRAT DE MESSAGES de la coquille de produit (#161, ADR 0028).
//
// Il remplace `railsbox-vault-browser-harness`, dont l'identifiant disait ce qu'il était : le
// contrat d'un harnais, à trois lignes, sans port, sans cadre et sans clé. Ce qui suit est un
// contrat de PRODUIT, versionné, et son encodage est refusé STRICTEMENT : un message qui n'est pas
// un objet, qui ne porte pas l'identifiant du contrat, qui porte une autre version ou dont le type
// n'est pas une chaîne reçoit un refus TYPÉ. Jamais un silence, jamais un repli.
//
// ## Ce qui est repris du spike #35, et ce qui ne l'est pas
//
// Repris : la STRUCTURE — canal privilégié établi avant qu'aucun document applicatif n'existe, port
// restreint transféré une fois, vérification triple de l'annonce. Non repris : la forme des messages
// (`vault.app-hello`, `vault.channel-grant`, `vault.status`), que l'ADR 0002 réserve nommément à
// #24 sous « Interfaces à ne pas figer ». Cette liste-là est une liste d'écueils, pas une base de
// départ : recopier ses noms aurait figé par inadvertance ce que l'ADR avait mis de côté.
//
// ## Deux canaux, deux vocabulaires
//
// Le canal PRIVILÉGIÉ (coquille ↔ Worker de confiance) et le port RESTREINT (coquille ↔ document
// applicatif) ne parlent pas la même langue, et c'est une propriété, pas une commodité de nommage :
// un type du canal privilégié posé sur le port restreint n'y est pas admis, et réciproquement.
// `estTypePrivilegie` existe pour que la coquille puisse refuser NOMMÉMENT la tentative la plus
// évidente — réclamer le canal privilégié depuis le port de l'application.

import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";

/**
 * Identité et version du contrat. La version est un ENTIER et se compare exactement : un document
 * applicatif qui parlerait une autre version est refusé, jamais servi « au mieux ».
 */
export const CONTRAT_COQUILLE = Object.freeze({
  id: "railsbox-vault-coquille",
  version: 1,
});

/** Les types du canal PRIVILÉGIÉ, entre la coquille et le Worker de confiance. */
export const TYPES_PRIVILEGIES = Object.freeze({
  /** Établissement du canal : la coquille transfère un port au Worker, avant tout document. */
  canal: "vault.coquille.canal-privilegie",
  /**
   * Geste de déverrouillage, porté par la SAISIE de l'utilisateur depuis #162 (ADR 0029).
   *
   * Il portait un jeton de harnais dans la tranche 1 ; il porte désormais un moyen — `phrase`,
   * `webauthn-prf` ou `recuperation` —, son geste, et l'ancre de version. Le jeton a quitté le
   * chemin de produit : `tests/unit/harnais-portes.test.mjs` rougit s'il y revient.
   */
  deverrouiller: "vault.coquille.deverrouiller",
  deverrouillageReponse: "vault.coquille.deverrouillage-reponse",
  /**
   * Demande de l'INVENTAIRE public de l'enveloppe : quels moyens ce coffre porte, et sous quelle
   * version. Il ne franchit que le canal PRIVILÉGIÉ — l'origine applicative n'apprend rien de
   * l'enveloppe, et le seul geste qu'elle obtient rend toujours ses deux champs.
   */
  inventaire: "vault.coquille.inventaire-prive",
  inventaireReponse: "vault.coquille.inventaire-prive-reponse",
  /**
   * Préparation d'un emplacement NEUF pour un moyen que la PAGE dérive.
   *
   * La page a besoin de l'identité de l'emplacement AVANT de dériver — la KEK y est liée par son
   * info HKDF (ADR 0021) —, et d'un sel calibré qu'elle ne choisit pas elle-même.
   */
  preparation: "vault.coquille.preparer-emplacement",
  preparationReponse: "vault.coquille.preparer-emplacement-reponse",
  /** Création du moyen de récupération. Le code repart UNE fois, par la réponse ci-dessous. */
  creerRecuperation: "vault.coquille.creer-recuperation",
  recuperationRendue: "vault.coquille.recuperation-rendue",
  /**
   * Ajout d'un moyen d'ouverture (phrase ou passkey) à un coffre déjà ouvert (#245, ADR 0020 et
   * 0028). La KEK arrive dérivée par la page (`CHAMP_DE_LA_KEK`, non extractible).
   */
  ajouterMoyen: "vault.coquille.ajouter-moyen",
  ajouterMoyenReponse: "vault.coquille.ajouter-moyen-reponse",
  /** Demande d'état : même question que sur le port restreint, sur l'autre canal et sous un autre nom. */
  etat: "vault.coquille.etat-prive",
  etatReponse: "vault.coquille.etat-prive-reponse",
  /**
   * DÉMARRAGE de l'application : le Worker installe le disque si besoin, ouvre son volume et boote
   * la VM (#163, ADR 0030, étape 3 du cycle de vie).
   *
   * Il est refusé sur un volume qui n'est pas ouvert — `VAULT_COQUILLE_ETAPE_HORS_ORDRE` —, et
   * c'est la preuve par l'échec de l'inverse : la VM démarre APRÈS le backend, jamais avant.
   */
  application: "vault.coquille.demarrer-application",
  applicationReponse: "vault.coquille.demarrer-application-reponse",
  parametresDemandes: "vault.coquille.parametres-demandes",
  parametresSaisis: "vault.coquille.parametres-saisis",
  parametresFermes: "vault.coquille.parametres-fermes",
  /** VIDE l'adresse applicative avant d'écrire un coffre (#603, ADR 0069) : Worker → page, puis retour. */
  vidageDemande: "vault.coquille.vidage-demande",
  vidageRendu: "vault.coquille.vidage-rendu",
  /**
   * REPREND une installation interrompue (#173, ADR 0037) : retire le volume applicatif orphelin
   * et ses voisins, puis réinstalle par le chemin ordinaire de `application`.
   *
   * Un geste RARE et DESTRUCTEUR, jamais automatique : la page ne l'émet qu'après un clic explicite
   * sur le bouton que la SIGNATURE d'une installation interrompue fait apparaître
   * (`signatureDInstallationInterrompue`). Le Worker REVÉRIFIE cette signature lui-même avant
   * d'agir — un clic n'est pas une preuve que rien n'a changé depuis que le bouton a été montré — et
   * refuse sans rien retirer si elle ne tient plus.
   */
  reprendreInstallation: "vault.coquille.reprendre-installation",
  reprendreInstallationReponse: "vault.coquille.reprendre-installation-reponse",
  /**
   * CONSTATER le DÉPHASAGE de versions (#236 T2, ADR 0042) : après le déverrouillage, la page demande
   * au Worker ce que le coffre et l'origine disent l'un de l'autre, pour montrer à l'accueil un refus
   * ou le bloc « Mettre à jour l'application ». Une LECTURE : rien n'est écrit ni booté, et le
   * démarrage redécide de lui-même — la réponse éclaire la page, elle ne l'autorise à rien.
   */
  dephasage: "vault.coquille.constater-le-dephasage",
  dephasageReponse: "vault.coquille.constater-le-dephasage-reponse",
  /**
   * SAUVEGARDER le coffre (#207, ADR 0039) : le Worker de confiance écrit l'archive du volume
   * `application`, avec l'enveloppe de récupération seule emportée, et la rend à la PAGE sous la
   * forme d'un `File` (`CHAMP_DE_L_ARCHIVE`). Jamais au document applicatif.
   */
  sauvegarder: "vault.coquille.sauvegarder-le-coffre",
  sauvegarderReponse: "vault.coquille.sauvegarder-le-coffre-reponse",
  /**
   * RESTAURER une archive dans un emplacement VIDE (#207, ADR 0039). La page transfère le `File`
   * choisi par l'utilisateur ; le coffre s'ouvre ensuite par les gestes de déverrouillage existants.
   */
  restaurer: "vault.coquille.restaurer-le-coffre",
  restaurerReponse: "vault.coquille.restaurer-le-coffre-reponse",
  /**
   * RÉVOQUER EN URGENCE (#207, ADR 0026 et 0039) : tout ce qui ouvre ce coffre est retiré, sauf
   * l'emplacement qui vient de l'ouvrir. Une version, une barrière, la page libre effacée.
   */
  revoquerEnUrgence: "vault.coquille.revoquer-en-urgence",
  revoquerEnUrgenceReponse: "vault.coquille.revoquer-en-urgence-reponse",
  /**
   * RETIRER LES AUTRES CODES DE RÉCUPÉRATION (#218, ADR 0020 & 0026) : retire tous les emplacements
   * de type 4 sauf celui que le code saisi ouvre, en laissant phrase et passkey intactes.
   */
  retirerAutresCodes: "vault.coquille.retirer-les-autres-codes",
  retirerAutresCodesReponse: "vault.coquille.retirer-les-autres-codes-reponse",
  /**
   * FERMETURE PROPRE (étape 7) : arrêter la VM, capturer l'instantané, `close()` le volume.
   *
   * Le `terminate()` du Worker vient APRÈS, et il est le fait de la page : `close()` attend les E/S
   * déjà ACCEPTÉES (#132) et laisse le volume dans l'état que la capture vient de décrire. Terminer
   * avant lui perd les écritures en vol et rend l'instantané incohérent avec le volume — donc écarté
   * à la réouverture, donc un boot à froid.
   *
   * Ce que ce motif n'est plus : le handle exclusif, lui, est relâché par le MOTEUR à la mort du
   * Worker — mesuré sur deux moteurs (#169, ADR 0031, constat 2 de la revue de la PR #174), contre
   * ce que le constat 6 de la revue de la PR #167 avait fait écrire ici.
   *
   * #163 écrit ce chemin ; #169 le NOMME verrouillage et lui donne ses deux déclencheurs.
   */
  fermeture: "vault.coquille.fermer-le-coffre",
  fermetureReponse: "vault.coquille.fermer-le-coffre-reponse",
  /**
   * BATTEMENT du Worker de confiance pendant un geste LONG (#163, ADR 0030, décision 3).
   *
   * Il n'est la réponse de personne : c'est une poussée, comme l'annonce de barrière, et il porte
   * la corrélation du geste en cours pour que la coquille sache QUELLE attente il prolonge.
   *
   * Sans lui, la borne de mort — trente secondes — déclarerait MORT un Worker parfaitement vivant
   * en train de booter une machine virtuelle, geste dont le dossier publie p95 = 125,9 s. Allonger
   * la borne à la durée du plus long geste aurait rendu la détection AVEUGLE pendant le boot,
   * c'est-à-dire exactement quand elle sert. Le battement garde la borne et change ce qu'elle
   * mesure : non plus « aucune réponse », mais « aucun SIGNE DE VIE ».
   *
   * Il ne franchit QUE le canal privilégié : le port restreint n'en reçoit jamais un.
   */
  battement: "vault.coquille.battement-prive",
  /** Annonce du Worker : une barrière de durabilité vient d'être acquittée. */
  barriere: "vault.coquille.barriere-privee",
  refus: "vault.coquille.refus-prive",
});

/** Les types du port RESTREINT, entre la coquille et le document applicatif. */
export const TYPES_APPLICATIFS = Object.freeze({
  /** Annonce du document applicatif, reçue sur `window`. Seul message accepté là. */
  annonce: "vault.coquille.annonce",
  /**
   * Réponse de la coquille sur `window`, SANS port (#603, ADR 0069) : cet onglet a pu montrer l'application
   * d'un autre coffre. Le document efface son `sessionStorage`, puis s'annonce de nouveau, `sessionVide`.
   */
  sessionAVider: "vault.coquille.session-a-vider",
  /** Réponse de la coquille sur `window`, porteuse du port restreint transféré. */
  octroi: "vault.coquille.octroi",
  /** Le premier geste ADMIS sur le port restreint (voir `admission-applicative.mjs`). */
  etat: "vault.coquille.etat",
  etatReponse: "vault.coquille.etat-reponse",
  /**
   * Le SECOND geste admis (#192, ADR 0038) : une requête HTTP vers l'application du guest.
   *
   * C'est le seul type neuf du port restreint depuis #161, et il est arrivé par le chemin que
   * l'ADR 0028 exige — un ADR, une entrée au § 10.5 de la spécification, et le cliquet
   * d'exhaustivité qui les relie. Ce qu'il porte : une méthode nommée, un chemin, trois en-têtes au
   * plus, et un corps encodé en base64. Ce qu'il ne porte jamais : une capacité — `sansCapacite`
   * refuse toujours tout tampon, et c'est pour cela que le corps est une CHAÎNE.
   */
  requeteHttp: "vault.coquille.requete-http",
  requeteHttpReponse: "vault.coquille.requete-http-reponse",
  /** Annonce poussée par la coquille : les écritures du guest sont durables. */
  barriere: "vault.coquille.barriere",
  refus: "vault.coquille.refus",
});

/**
 * Les types du CANAL DE RELAIS, entre la coquille et son Worker de confiance (#192, ADR 0038).
 *
 * C'est un TROISIÈME vocabulaire, et il a son propre canal — un `MessageChannel` transféré au Worker
 * dans la même poignée de main que le canal privilégié, et jamais confondu avec lui. Le motif tient
 * en une phrase : le canal privilégié porte les clés, les enveloppes et les gestes de l'utilisateur,
 * et il ne doit pas apprendre à porter le trafic d'une application. Un type de relais posé sur le
 * canal privilégié est refusé ; un type privilégié posé sur le canal de relais l'est aussi ; et le
 * port restreint ne connaît ni l'un ni l'autre.
 *
 * Ce canal ne transporte que des données : une méthode, un chemin, des en-têtes nommés, un corps en
 * base64, un statut. Jamais une clé, jamais un handle, jamais un cookie — le bocal reste dans le
 * Worker (`relais-http.mjs`).
 */
export const TYPES_RELAIS = Object.freeze({
  requete: "vault.relais.requete",
  reponse: "vault.relais.reponse",
  refus: "vault.relais.refus",
});

const TYPES_DE_RELAIS_CONNUS = Object.freeze(new Set(Object.values(TYPES_RELAIS)));

/** @param {unknown} type */
export function estTypeDeRelais(type) {
  return typeof type === "string" && TYPES_DE_RELAIS_CONNUS.has(type);
}

const TYPES_PRIVILEGIES_CONNUS = Object.freeze(new Set(Object.values(TYPES_PRIVILEGIES)));

/**
 * Les types du canal privilégié qui RÉPONDENT à une demande, et qu'un appelant doit donc apparier.
 *
 * La liste est DÉRIVÉE de `TYPES_PRIVILEGIES`, jamais recopiée, et c'est la correction d'une classe
 * de défauts plutôt que d'un cas : `public/main.mjs` en tenait une copie à la main, et ajouter un
 * type de réponse sans l'y inscrire faisait attendre la page pour toujours — pas d'erreur, pas de
 * refus, pas de journal, seulement un geste qui n'aboutit jamais. C'est arrivé deux fois en écrivant
 * #162, sous deux formes différentes ; une liste dérivée ne peut pas être en retard sur la table
 * dont elle vient.
 *
 * Le critère est le NOM : un type de réponse s'appelle `…Reponse`, ou nomme ce qu'il rend une fois
 * (`recuperationRendue`). `refus` en fait partie — c'est la réponse de tout le reste. Les trois
 * types qui ne répondent à rien (`canal`, `barriere`, et les demandes elles-mêmes) n'y sont pas.
 */
export const REPONSES_PRIVILEGIEES = Object.freeze(
  new Set(
    Object.entries(TYPES_PRIVILEGIES)
      .filter(([nom]) => nom.endsWith("Reponse") || nom === "recuperationRendue" || nom === "refus")
      .map(([, type]) => type),
  ),
);

/**
 * Le champ que DEUX réponses du canal privilégié portent depuis #239 — `deverrouillageReponse` et
 * `inventaireReponse` : ce que le Worker de confiance a CONSTATÉ de la feuille de récupération (un
 * code encore présent dans l'enveloppe a ouvert ce coffre sur cet appareil, `preuve-de-la-feuille.mjs`).
 *
 * Le contrat reste en version 1, comme pour `enveloppeMigree` (ADR 0027) : le champ s'AJOUTE à deux
 * réponses que le même déploiement émet et lit, jamais au port restreint. Ce qui le versionne est sa
 * lecture : seul le booléen `true` vaut preuve. Absent, faux, ou de toute autre forme — un Worker
 * d'avant #239, un message altéré —, il est REFUSÉ comme preuve et lu « non éprouvée » : l'inconnu
 * coûte au pire une saisie du code, jamais un écran de travail.
 */
export const CHAMP_DE_LA_FEUILLE = "feuilleEprouvee";

/** @param {Record<string, unknown> | null | undefined} corps */
export function feuilleEprouveeDuMessage(corps) {
  return corps?.[CHAMP_DE_LA_FEUILLE] === true;
}

/**
 * Le champ de `inventaireReponse` qui porte la taille ANNONCÉE d'une sauvegarde, en octets (#269).
 * Même régime que `feuilleEprouvee` : il s'ajoute à une réponse du canal privilégié, et seul un
 * entier positif vaut annonce ; absent ou de toute autre forme, il est lu « inconnue » et la page
 * ne dit pas de chiffre.
 */
export const CHAMP_DE_LA_TAILLE = "tailleDeSauvegarde";

/** @param {Record<string, unknown> | null | undefined} corps */
export function tailleDeSauvegardeDuMessage(corps) {
  const taille = corps?.[CHAMP_DE_LA_TAILLE];
  return Number.isSafeInteger(taille) && taille > 0 ? taille : null;
}

/** @param {unknown} type */
export function estTypePrivilegie(type) {
  return typeof type === "string" && TYPES_PRIVILEGIES_CONNUS.has(type);
}

/**
 * Enveloppe un message du contrat. Le corps est recopié TEL QUEL après contrôle : c'est
 * `sansCapacite` qui décide de ce qui a le droit d'y figurer, et il refuse plutôt que de filtrer.
 *
 * @param {string} type
 * @param {Record<string, unknown>} [corps]
 */
export function enveloppeDeMessage(type, corps = {}) {
  if (typeof type !== "string" || type.length === 0) {
    throw new Error("Un message du contrat de coquille doit porter un type non vide.");
  }
  exigerCorpsSansIdentite(corps);
  sansCapacite(corps);
  return Object.freeze({
    contrat: CONTRAT_COQUILLE.id,
    version: CONTRAT_COQUILLE.version,
    type,
    ...corps,
  });
}

/**
 * Les trois champs d'IDENTITE d'un message. Un corps qui en porte un est refusé, jamais fusionné.
 *
 * L'étalement du corps vient APRÈS ces trois champs — c'est ce qui rend `enveloppeDeMessage`
 * lisible d'un regard —, si bien qu'un corps portant `version` écrasait la version du CONTRAT par
 * la sienne. Le message partait alors avec la mauvaise version, et le décodeur d'en face le
 * refusait sous `VAULT_COQUILLE_CONTRAT_REFUSE` : un message parfaitement formé, jeté par sa propre
 * moitié réceptrice, sans qu'aucune des deux ne soit fautive.
 *
 * Le défaut a été trouvé par EXÉCUTION en écrivant #162 : la réponse d'inventaire portait la
 * version de l'enveloppe sous le nom `version`. Il ne se voyait nulle part — le corps était bien
 * formé, le refus était typé, et le seul symptôme était une promesse qui n'aboutissait jamais. La
 * correction est double : le champ s'appelle désormais `versionEnveloppe`, et cette garde interdit
 * que la collision se reproduise un jour sous un autre nom.
 */
const CHAMPS_DIDENTITE = Object.freeze(["contrat", "version", "type"]);

/** @param {Record<string, unknown>} corps */
function exigerCorpsSansIdentite(corps) {
  for (const champ of CHAMPS_DIDENTITE) {
    if (Object.hasOwn(corps ?? {}, champ)) {
      throw new Error(
        `Un corps de message ne peut pas porter « ${champ} » : il recouvrirait l'identité du contrat, et le décodeur d'en face refuserait un message pourtant bien formé.`,
      );
    }
  }
}

/**
 * Le NOM du seul champ qui puisse porter une capacité, et seulement sur le canal PRIVILÉGIÉ.
 *
 * Une passkey se dérive dans la PAGE — `navigator.credentials` n'existe pas dans un Worker
 * (ADR 0021, décision 5) —, et la KEK obtenue doit rejoindre le Worker de confiance qui détient
 * l'enveloppe. Ce qui franchit alors le port est une `CryptoKey` NON EXTRACTIBLE : un handle
 * opaque, dont les octets ne sont atteignables par aucune voie normative (ADR 0021, décision 7,
 * ligne « GARANTI »). La sortie PRF brute, elle, ne quitte jamais la page.
 *
 * C'est la SEULE dérogation à `sansCapacite`, et elle est écrite ici plutôt que contournée à
 * l'appel :
 *
 *  - elle ne vaut que pour les types du canal privilégié, qu'aucun message du document applicatif
 *    n'atteint (`estTypePrivilegie` le contrôle, et `evaluerRequete` refuse ces types sur le port
 *    restreint sous `VAULT_COQUILLE_PORT_PRIVILEGIE_REFUSE`) ;
 *  - elle ne vaut que pour ce champ-là, et sous ce constructeur-là ;
 *  - elle EXIGE `extractable === false`. Une `CryptoKey` extractible est un secret que du code
 *    peut relire : la laisser passer rendrait la dérogation aussi large que ce qu'elle prétend
 *    interdire.
 */
export const CHAMP_DE_LA_KEK = "kek";

/**
 * Enveloppe un message du canal PRIVILÉGIÉ, qui peut porter une KEK non extractible.
 *
 * Tout le reste du corps passe par `sansCapacite`, inchangé : la dérogation ne s'étend pas d'un
 * champ à son voisin. Un type applicatif est refusé d'emblée — c'est ce qui rend impossible, par
 * construction et non par convention, qu'une `CryptoKey` parte vers l'origine applicative.
 *
 * @param {string} type un type de `TYPES_PRIVILEGIES`
 * @param {Record<string, unknown>} [corps]
 */
export function enveloppePrivilegiee(type, corps = {}) {
  if (!estTypePrivilegie(type)) {
    throw new Error(
      `« ${type} » n'est pas un type du canal privilégié : seul celui-ci peut porter une capacité.`,
    );
  }
  const { [CHAMP_DE_LA_KEK]: kek, [CHAMP_DE_L_ARCHIVE]: archive, ...reste } = corps;
  if (kek === undefined && archive === undefined) return enveloppeDeMessage(type, corps);
  if (kek !== undefined) exigerKekOpaque(kek);
  if (archive !== undefined) exigerArchiveAdmise(type, archive);
  exigerCorpsSansIdentite(reste);
  sansCapacite(reste);
  return Object.freeze({
    contrat: CONTRAT_COQUILLE.id,
    version: CONTRAT_COQUILLE.version,
    type,
    ...(kek === undefined ? {} : { [CHAMP_DE_LA_KEK]: kek }),
    ...(archive === undefined ? {} : { [CHAMP_DE_L_ARCHIVE]: archive }),
    ...reste,
  });
}

/**
 * Le NOM du seul champ qui puisse porter une ARCHIVE, et seulement sur deux types privilégiés
 * (#207, ADR 0039).
 *
 * Un `File` n'est pas une capacité au sens de l'ADR 0002 : il ne donne accès à rien d'autre qu'à
 * ses propres octets, figés, et il ne permet d'écrire nulle part. `sansCapacite` le refuse pourtant,
 * et il a raison de le faire PAR DÉFAUT : sur le port restreint, un `File` serait un octet du coffre
 * franchissant la frontière. La dérogation est donc écrite ici, bornée comme celle de la KEK :
 *
 *  - elle ne vaut que pour `sauvegarderReponse` (Worker → page) et `restaurer` (page → Worker), deux
 *    types du canal privilégié qu'aucun message du document applicatif n'atteint ;
 *  - elle ne vaut que pour ce champ, et pour un `File` ou un `Blob` — jamais un tampon, un flux ou
 *    un handle, qui restent refusés partout.
 */
export const CHAMP_DE_L_ARCHIVE = "archive";

/** Les deux types qui ont le droit de porter `CHAMP_DE_L_ARCHIVE`, et aucun autre. */
export const TYPES_PORTEURS_D_ARCHIVE = Object.freeze(
  new Set([TYPES_PRIVILEGIES.sauvegarderReponse, TYPES_PRIVILEGIES.restaurer]),
);

/** @param {string} type @param {unknown} archive */
function exigerArchiveAdmise(type, archive) {
  if (!TYPES_PORTEURS_D_ARCHIVE.has(type)) {
    throw refusDeCapacite(`une archive sur « ${type} », qui n'en porte jamais`);
  }
  if (!estUneArchive(archive)) {
    throw refusDeCapacite(
      `« ${CHAMP_DE_L_ARCHIVE} » n'est pas un fichier (${archive?.constructor?.name ?? typeof archive})`,
    );
  }
}

/**
 * Une valeur est-elle un VRAI `Blob` — un `File` en est un ?
 *
 * La dérogation juge ce qu'EST la valeur, par `instanceof`, et non le nom que porte son constructeur
 * (revue de la PR #208, constat 8) : `{ constructor: { name: "File" } }` était admis. Le refus de
 * `sansCapacite` juge au nom, et c'est juste dans ce sens-là — un faux positif y refuse de trop ;
 * une ADMISSION jugée au nom admettrait de trop. Un moteur sans `Blob` n'admet rien.
 *
 * @param {unknown} valeur
 */
export function estUneArchive(valeur) {
  return typeof Blob === "function" && valeur instanceof Blob;
}

/** @param {unknown} kek */
function exigerKekOpaque(kek) {
  const nom = kek?.constructor?.name;
  if (nom !== "CryptoKey") {
    throw refusDeCapacite(`« ${CHAMP_DE_LA_KEK} » n'est pas une CryptoKey (${nom ?? typeof kek})`);
  }
  if (kek.extractable !== false) {
    throw refusDeCapacite("une CryptoKey EXTRACTIBLE, dont les octets se relisent");
  }
}

/**
 * Longueur maximale d'un TYPE, en caractères. Cent vingt-huit, soit près de six fois le plus long
 * type du contrat (`vault.coquille.etat-prive-reponse`, vingt-neuf caractères).
 *
 * Elle existe parce que le contrat ne bornait que la PROFONDEUR d'un corps, jamais sa taille : la
 * revue de #166 a posté quarante messages dont le seul champ `type` faisait deux cent mille
 * caractères. Un type n'est pas une charge utile ; au-delà de cette borne, ce n'en est pas un.
 */
export const TAILLE_MAXIMALE_DU_TYPE = 128;

/**
 * Longueur maximale d'un identifiant de CORRÉLATION, et son alphabet.
 *
 * Il est rendu TEL QUEL à l'appelant : c'est donc une valeur du guest qui revient au guest, et elle
 * doit être bornée et close pour que ce retour ne soit jamais un canal. Soixante-quatre caractères
 * suffisent à un UUID comme à un compteur ; l'alphabet exclut tout ce qui ne serait pas un
 * identifiant.
 */
export const TAILLE_MAXIMALE_DE_CORRELATION = 64;
const CORRELATION_ADMISE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Un identifiant de corrélation admissible, ou `null`.
 *
 * @param {unknown} valeur
 * @returns {string | null}
 */
export function correlationAdmise(valeur) {
  if (typeof valeur !== "string") return null;
  if (valeur.length > TAILLE_MAXIMALE_DE_CORRELATION) return null;
  return CORRELATION_ADMISE.test(valeur) ? valeur : null;
}

/**
 * Longueur à laquelle un type REFUSÉ est tronqué avant d'être rendu à son émetteur.
 *
 * Il ne va nulle part ailleurs : depuis la revue de #166, le relevé de la coquille ne porte plus que
 * des COMPTEURS, et aucune chaîne du guest n'y entre. Ce qui revient au guest est ce que le guest a
 * envoyé, borné — assez pour qu'un développeur reconnaisse son message, trop peu pour être un canal.
 */
export const TAILLE_MAXIMALE_DU_TYPE_RENDU = 64;

/** @param {string} type */
export function typeRendu(type) {
  return type.length <= TAILLE_MAXIMALE_DU_TYPE_RENDU
    ? type
    : `${type.slice(0, TAILLE_MAXIMALE_DU_TYPE_RENDU)}…`;
}

/**
 * Décode STRICTEMENT un message reçu. Cinq refus, dans cet ordre, et chacun a sa raison :
 *
 *  1. ce n'est pas un objet — un nombre, une chaîne, `null`, un tableau : rien à décoder ;
 *  2. l'identifiant du contrat n'est pas le nôtre — un autre logiciel parle sur le même canal ;
 *  3. la version diffère — servir « au mieux » une version inconnue est la façon la plus banale
 *     d'accepter un message qu'on n'a pas compris ;
 *  4. le type n'est pas une chaîne — tout le traitement suivant en dépend.
 *
 * L'ordre compte : un objet venu d'un autre logiciel ne doit pas recevoir un diagnostic de version,
 * qui lui apprendrait quelque chose de nous sans rien nous apprendre de lui.
 *
 * @param {unknown} valeur
 * @returns {{ ok: true, type: string, message: Record<string, unknown> }
 *          | { ok: false, code: string }}
 */
export function decoderMessage(valeur) {
  if (typeof valeur !== "object" || valeur === null || Array.isArray(valeur)) {
    return { ok: false, code: CODES_REFUS_COQUILLE.messageMalforme };
  }
  const message = /** @type {Record<string, unknown>} */ (valeur);
  if (message.contrat !== CONTRAT_COQUILLE.id) {
    return { ok: false, code: CODES_REFUS_COQUILLE.contratRefuse };
  }
  if (message.version !== CONTRAT_COQUILLE.version) {
    return { ok: false, code: CODES_REFUS_COQUILLE.contratRefuse };
  }
  if (typeof message.type !== "string" || message.type.length === 0) {
    return { ok: false, code: CODES_REFUS_COQUILLE.messageMalforme };
  }
  // Un type au-delà de la borne n'est pas un type : c'est une charge utile déguisée en type, et la
  // refuser ICI est ce qui empêche qu'elle soit recopiée plus loin (revue de #166, constat 3).
  if (message.type.length > TAILLE_MAXIMALE_DU_TYPE) {
    return { ok: false, code: CODES_REFUS_COQUILLE.messageMalforme };
  }
  return { ok: true, type: message.type, message };
}

/**
 * Constructeurs de valeurs que le port restreint ne doit JAMAIS transporter (ADR 0002, tableau des
 * capacités : « ne peut transporter une clé, un handle, un descripteur de fichier ou une capacité
 * transférable »).
 *
 * La liste est nommée plutôt que devinée, et elle est cherchée par le NOM du constructeur : ces
 * types n'existent pas tous dans tous les contextes — un Worker n'a pas `OffscreenCanvas` partout,
 * une page n'a pas `FileSystemSyncAccessHandle` —, et un `instanceof` sur un global absent lèverait
 * une exception au lieu de rendre un refus.
 */
const CONSTRUCTEURS_INTERDITS = Object.freeze([
  "MessagePort",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "CryptoKey",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "ImageBitmap",
  "OffscreenCanvas",
  "RTCDataChannel",
  "FileSystemHandle",
  "FileSystemFileHandle",
  "FileSystemDirectoryHandle",
  "FileSystemSyncAccessHandle",
  "Blob",
  "File",
  "Function",
]);

const INTERDITS = new Set(CONSTRUCTEURS_INTERDITS);

/** Profondeur au-delà de laquelle un corps de message est refusé plutôt que parcouru. */
const PROFONDEUR_MAXIMALE = 8;

/**
 * Refuse une valeur qui transporterait autre chose que des données. Le contrôle est RÉCURSIF et
 * s'arrête au premier interdit rencontré.
 *
 * Le geste admis rend un objet de nombres, de chaînes et de booléens ; tout le reste serait un
 * défaut de programmation de la coquille et non une entrée hostile — d'où l'exception plutôt qu'un
 * refus poli. Elle porte le code `VAULT_COQUILLE_CAPACITE_DANS_UN_MESSAGE`, et l'épreuve la cherche.
 *
 * @param {unknown} valeur
 * @param {number} [profondeur]
 */
export function sansCapacite(valeur, profondeur = 0) {
  if (profondeur > PROFONDEUR_MAXIMALE) throw refusDeCapacite("profondeur");
  if (valeur === null || valeur === undefined) return valeur;
  const nature = typeof valeur;
  if (nature === "string" || nature === "number" || nature === "boolean") return valeur;
  if (nature !== "object") throw refusDeCapacite(nature);
  const nom = valeur.constructor?.name;
  if (nom && INTERDITS.has(nom)) throw refusDeCapacite(nom);
  if (ArrayBuffer.isView(valeur)) throw refusDeCapacite("vue sur un tampon");
  for (const entree of Array.isArray(valeur) ? valeur : Object.values(valeur)) {
    sansCapacite(entree, profondeur + 1);
  }
  return valeur;
}

/** @param {string} quoi */
function refusDeCapacite(quoi) {
  const erreur = new Error(
    `Un message de la coquille transportait « ${quoi} » : seules des données franchissent le port.`,
  );
  erreur.code = CODES_REFUS_COQUILLE.capaciteDansUnMessage;
  return erreur;
}
