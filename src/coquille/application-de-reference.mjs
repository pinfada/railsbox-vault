// L'ÉTAPE 3 du cycle de vie, DANS le Worker de confiance : le backend, puis la VM (#163, ADR 0030).
//
// Jusqu'ici, faire booter Rails sur un volume OPFS était un BANC — `public/vm/reference-banc.mjs` et
// ses phases, pilotés par `tests/e2e/`. La table d'avancement de `docs/architecture.md` le disait
// sans détour : « étape 3 — banc, la VM n'est pas dans la coquille ». Ce module l'y amène, et il
// n'en réécrit rien : le boot est celui de `src/vm/boot-de-reference.mjs`, déplacé et non recopié.
//
// ## Ce que la coquille APPORTE, et que le banc n'avait pas
//
//  - **la clé.** Le banc ouvre le volume du guest sous le jeton du harnais (`cle-du-banc.mjs`) ; la
//    coquille l'ouvre sous la clé développée de son enveloppe (ADR 0020, #162). C'est la seule
//    différence entre les deux chemins, et c'est pour elle que `ouvrirLeVolumeDuGuest` est injecté ;
//  - **l'ordre.** Un boot demandé avant l'ouverture du backend est refusé par
//    `VAULT_COQUILLE_ETAPE_HORS_ORDRE` (`cycle-de-vie.mjs`), et non découvert à mi-chemin ;
//  - **l'installation.** Un coffre neuf ne contient pas l'application : la coquille l'y VERSE au
//    premier démarrage, dans un volume qui naît ANONYME et ne devient identifié qu'une fois le
//    disque écrit et flushé — la règle de `phasePrepare`, tenue ici aussi.
//
// ## Deux volumes, un seul coffre — et pourquoi
//
// La coquille tient le volume `coquille` depuis #161 : trente-deux secteurs, l'état et le compte de
// barrières. Le disque de l'application est un AUTRE volume, `application`, et ce n'est pas une
// commodité :
//
//  - un volume déclare sa taille à sa NAISSANCE et ne grandit pas (`opfs-volume-ouverture.mjs`,
//    « fournie, elle doit correspondre exactement »). Le coffre est créé au premier geste de
//    déverrouillage, bien avant qu'on sache si une application sera installée ;
//  - l'ADR 0018 range déjà les applications par volume, et c'est la forme vers laquelle #24 va ;
//  - les deux sont scellés sous la MÊME clé de volume, développée de la MÊME enveloppe, avec des
//    identifiants de volume DISTINCTS — sans quoi un secteur de l'un se rejouerait dans l'autre
//    (ADR 0015, données associées). `identites-du-coffre.mjs` les nomme (ADR 0039).
//
// L'identifiant du volume applicatif était TIRÉ à sa création par l'ouvreur. Depuis le 13/09/2026
// (#207, ADR 0039), il est celui du COFFRE — la constante que l'enveloppe authentifie —, et le
// volume `coquille` a reçu une constante distincte : jamais deux volumes sous la même clé et le
// même identifiant. Le manifeste voisin en reste la source à la lecture (ADR 0016).

import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { PLAFOND_DU_DEMARRAGE_EN_SECONDES } from "./durees-annoncees.mjs";
import {
  ADRESSE_DESCRIPTEUR,
  DESCRIPTEUR_VERSION_ATTENDUE,
  adresseDuDescripteur,
  estIdentifiantDuCatalogue,
  formeDuDescripteur,
  identifiantDuCatalogue,
  lireLeDescripteur,
  prefixeDuCatalogue,
} from "./descripteur-applicatif.mjs";
import { adressesDuRuntime } from "./adresses-du-runtime.mjs";
import { distributionRefuseePubliee, horsConnexionPublie } from "./hors-connexion.mjs";
import {
  constaterPourLaPage,
  lireEtPreparer,
  refusDeDemarrage,
} from "./preparation-du-demarrage.mjs";
import { lireLIdentiteDeLApplication } from "./identite-de-l-application.mjs";
import { IDENTIFIANT_DU_COFFRE } from "./identites-du-coffre.mjs";
import { daterCreationContinue } from "../vm/opfs-creation-continue.mjs";
import { openOpfsVolume } from "../vm/opfs-block-backend.mjs";
import { libererPourLeVolume } from "../vm/magasin-opfs.mjs";
import { prechargerLeRuntime } from "../vm/prechargement-des-artefacts.mjs";
import { ATTENTE_MAX_DU_VERROU_MS } from "../vm/verrou-des-artefacts.mjs";
import {
  manifestSidecarName,
  openOpfsSyncAccess,
  statOpfsVolume,
} from "../vm/opfs-sync-access.mjs";
import {
  openVolumeForWrite,
  readVolumeManifest,
  revokeVolumeManifest,
  writeVolumeManifest,
} from "../vm/opfs-volume-open.mjs";
import { verserFluxDansVolume } from "../vm/versement-de-disque.mjs";
import { miseAJourPubliee, suivreLeConstat } from "./mise-a-jour-applicative.mjs";
import { VOLUME_ALGORITHM, createManifest } from "../vm/volume-manifest.mjs";
import {
  echecDInstallationReconnu,
  manifesteEstLisible,
  signatureDInstallationInterrompue,
} from "./installation-interrompue.mjs";
import { booterLePaquet } from "./boot-du-paquet.mjs";

/**
 * La LECTURE et la FORME du descripteur vivent dans `descripteur-applicatif.mjs` depuis #236 ; elles
 * sont RÉEXPORTÉES ici parce que ce module reste l'entrée du chemin de démarrage, et qu'une épreuve
 * n'a pas à connaître la coupe interne pour exiger un refus.
 */
export {
  ADRESSE_DESCRIPTEUR,
  DESCRIPTEUR_VERSION_ATTENDUE,
  adresseDuDescripteur,
  adressesDuRuntime,
  estIdentifiantDuCatalogue,
  formeDuDescripteur,
  identifiantDuCatalogue,
  lireLeDescripteur,
  prefixeDuCatalogue,
};

/** La signature (#173) et la lecture du manifeste vivent dans `installation-interrompue.mjs` (#250). */
export { manifesteEstLisible, signatureDInstallationInterrompue };

/** Nom du volume qui porte le disque de l'application. Voir l'en-tête : ce n'est pas `coquille`. */
export const NOM_DU_VOLUME_APPLICATIF = "application";

/** @param {string} code @param {string} message */
function refus(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * Le DESCRIPTEUR DE MANIFESTE que le volume applicatif doit déclarer (`SEC-UPDATE-001`).
 *
 * `minWriter` est la version en cours, le choix le plus strict — c'est celui du banc, et deux
 * chemins qui écrivent le même format n'ont pas à en choisir deux.
 *
 * @param {object} descripteur
 */
export function descripteurDeManifeste(descripteur) {
  return {
    runtime: {
      version: descripteur.runtime.version,
      artifact: null,
      minWriter: descripteur.runtime.version,
    },
    // Le SCHÉMA de la graine installée (#236 T2, ADR 0042) : un coffre né depuis T2 le dit, et la
    // décision de déphasage n'a rien à déduire pour lui.
    app: {
      id: descripteur.application.id,
      version: descripteur.application.version,
      schema: descripteur.application.schema,
    },
  };
}

/**
 * INSTALLE l'application dans son volume, si elle ne s'y trouve pas encore.
 *
 * L'ordre est celui de `phasePrepare`, et il est le contrat : le volume naît ANONYME — son manifeste
 * n'est inscrit qu'une fois le disque écrit ET flushé —, si bien qu'une installation interrompue
 * laisse un volume non identifié, donc non ouvrable en écriture. Un demi-disque qui se croirait
 * complet serait bien pire qu'une installation à refaire.
 *
 * **Trois issues, et pas une de plus :**
 *
 *  - le manifeste voisin est là → `{ installee: false }`. Réinstaller effacerait ce que le guest a
 *    écrit depuis, ce qu'aucun geste de démarrage n'a le droit de faire ;
 *  - rien n'existe → le disque est versé, puis le volume devient identifié ;
 *  - **le fichier de volume existe SANS manifeste → REFUS**, `VAULT_COQUILLE_VOLUME_APPLICATIF_SANS_MANIFESTE`.
 *    C'est le cas que la première rédaction traitait comme un volume neuf : elle versait le disque
 *    par-dessus, sans un geste et sans un mot. Un volume anonyme est soit une installation
 *    interrompue, soit autre chose ; dans les deux cas, l'écraser est une décision que la coquille
 *    n'a pas à prendre seule. Ce qu'il faudra pour l'identifier ou le réparer est une question
 *    ouverte, et elle est nommée dans l'ADR 0030 plutôt que tranchée ici.
 *
 * Les quatre primitives du support sont INJECTÉES, comme celles de `exclusivite-du-volume.mjs` :
 * sans elles, cette fonction ne serait mesurable que par un navigateur portant un demi-gibioctet
 * d'artefacts, donc jamais par une campagne de mutation.
 *
 * @param {{ descripteur: object, cleDeVolume: () => Promise<Uint8Array>, observer?: Function,
 *           ouvrir?: Function, verser?: Function, revoquer?: Function, inscrire?: Function,
 *           openHandle?: Function }} options
 */
export async function installerSiNecessaire({
  descripteur,
  cleDeVolume,
  observer = statOpfsVolume,
  ouvrir = openOpfsVolume,
  dater = daterCreationContinue,
  verser = verserFluxDansVolume,
  revoquer = revokeVolumeManifest,
  inscrire = writeVolumeManifest,
  openHandle = openOpfsSyncAccess,
  lireLeManifeste = readVolumeManifest,
  libererLaPlace = libererPourLeVolume,
}) {
  const nom = NOM_DU_VOLUME_APPLICATIF;
  // La taille du VOLUME est celle du disque de données, pas celle du fichier de graine : la graine
  // est l'image d'un disque de cette taille exactement, et le volume déclare la sienne à sa
  // naissance, sans jamais grandir (`opfs-volume-ouverture.mjs`).
  const octets = descripteur.graine.disqueOctets;
  if (await constaterLInstallation({ nom, octets, observer, openHandle, lireLeManifeste })) {
    return { installee: false, volume: nom, octets };
  }

  // Rien n'existe : le manifeste est révoqué d'abord, pour que rien ne puisse ouvrir un volume à
  // demi versé entre-temps.
  await revoquer(nom);
  // Le magasin d'artefacts CÈDE au volume (ADR 0006, #247) : s'il manque la place de le créer, le
  // cache est vidé AVANT la première écriture du volume, jamais après.
  await libererLaPlace(octets);
  try {
    return await installerDansUnVolumeNeuf({
      descripteur,
      cleDeVolume,
      ouvrir,
      dater,
      verser,
      inscrire,
      nom,
      octets,
    });
  } catch (erreur) {
    // Un échec APRÈS la création du volume laisse ce que le démarrage suivant trouverait : il est
    // reconnu tout de suite, signature comprise (#250), au lieu de remonter nu.
    throw await echecDInstallationReconnu({ erreur, nom, octets, observer, openHandle });
  }
}

/**
 * VERSE, DATE, puis INSCRIT le manifeste — l'installation proprement dite, sur un volume qui n'existe
 * pas encore. Extraite de `installerSiNecessaire` pour que tout échec y soit reconnu (#250).
 */
async function installerDansUnVolumeNeuf({
  descripteur,
  cleDeVolume,
  ouvrir,
  dater,
  verser,
  inscrire,
  nom,
  octets,
}) {
  const backend = await ouvrirLeVolumeNeuf({ ouvrir, cleDeVolume, nom, octets });
  try {
    const verse = await verserLaGraine(backend, descripteur, verser);
    const ecrits = typeof verse === "number" ? verse : verse.ecrits;
    if (ecrits !== descripteur.graine.octets) {
      throw refus(
        CODES_REFUS_COQUILLE.applicationAbsente,
        `Graine tronquée : ${ecrits} octets reçus sur ${descripteur.graine.octets}.`,
      );
    }
    await dater({ backend });
    await inscrireLeManifeste({
      inscrire,
      nom,
      descripteur,
      octets,
      identifiantVolume: backend.identifiantVolume,
    });
    return { installee: true, volume: nom, octets, ecrits };
  } finally {
    await backend.close();
  }
}

/**
 * INSCRIT le manifeste, DERNIER geste de l'installation : le volume devient identifié, donc
 * ouvrable en écriture. Tout ce qui précède laisse un volume ANONYME, et c'est ce qui rend une
 * installation interrompue reconnaissable.
 */
async function inscrireLeManifeste({ inscrire, nom, descripteur, octets, identifiantVolume }) {
  const descripteurManifeste = descripteurDeManifeste(descripteur);
  await inscrire(
    nom,
    createManifest({
      runtime: descripteurManifeste.runtime,
      app: descripteurManifeste.app,
      volumeSize: octets,
      identity: { algorithm: "sha-256", digest: null },
      volume: { id: identifiantVolume, algorithm: VOLUME_ALGORITHM },
    }),
  );
}

/**
 * CONSTATE ce que le support porte déjà, et rend `true` si l'application est installée.
 *
 * Extrait de `installerSiNecessaire` : les deux issues qui n'installent RIEN se jugent sur le seul
 * état observé, et elles se lisent mieux ensemble. Un volume ANONYME est refusé plutôt qu'écrasé —
 * c'est soit une installation interrompue, soit autre chose, et l'écraser est une décision que la
 * coquille n'a pas à prendre seule (constat 7 de la revue de la PR #171). La SIGNATURE de laquelle
 * il s'agit accompagne le refus, dans son contexte — jamais dans son message, qui reste identique
 * dans les deux cas : c'est le geste (#173), pas ce module, qui décide quoi en faire.
 */
async function constaterLInstallation({ nom, octets, observer, openHandle, lireLeManifeste }) {
  const manifesteExistant = await observer(manifestSidecarName(nom));
  const manifesteLisible =
    manifesteExistant.present && (await manifesteEstLisible(nom, lireLeManifeste));
  if (manifesteLisible) return true;
  const volumeExistant = await observer(nom);
  if (!volumeExistant.present) return false;
  const signature = await signatureDInstallationInterrompue({
    nom,
    octetsAnnonces: octets,
    observer,
    openHandle,
  });
  throw Object.assign(
    refus(
      CODES_REFUS_COQUILLE.volumeApplicatifSansManifeste,
      manifesteExistant.present
        ? `Le volume « ${nom} » porte un manifeste voisin illisible : la coquille ne l'écrase pas pour installer.`
        : `Le volume « ${nom} » existe sans manifeste : la coquille ne l'écrase pas pour installer.`,
    ),
    {
      installationInterrompue: signature.interrompue,
      motifDeLaSignature: signature.motif,
      tailleDuVolume: volumeExistant.size,
    },
  );
}

/**
 * VERSE la graine, et TRADUIT l'échec du versement en refus TYPÉ.
 *
 * Le versement lève sur deux manques, et l'un est neuf (#236) : les octets reçus n'ont pas
 * l'empreinte que l'origine déclare. Sans cette traduction, l'exception remonterait nue jusqu'au
 * canal privilégié, qui la réduit à « démarrage refusé » sans code — la coquille dirait à la
 * personne que quelque chose a échoué sans dire QUOI, là où l'installation d'une application absente
 * ou altérée a déjà son code et sa conduite (`applicationAbsente`).
 */
async function verserLaGraine(backend, descripteur, verser) {
  try {
    return await verser(backend, `${descripteur.prefixeDesArtefacts}${descripteur.graine.nom}`, {
      // L'EMPREINTE de la graine est confrontée PENDANT le versement, sur les octets reçus : un
      // écart refuse l'installation au lieu de sceller dans le coffre une base que l'origine n'a
      // pas produite. Jusqu'à #236, l'empreinte du fichier écrit était rendue mais celle de la
      // SOURCE n'était comparée à rien.
      empreinteAttendue: descripteur.graine.sha256,
      // Une graine COMPRESSÉE (gzip, #236 T2) se décompresse en flux ; son empreinte et sa taille
      // restent celles de l'image décompressée, qui BORNE aussi la décompression (anti-bombe).
      compression: descripteur.graine.compression ?? null,
      transfertOctets: descripteur.graine.transfertOctets ?? null,
      octetsMax: descripteur.graine.octets,
      // Un volume neuf scellé se relit à ZÉRO (ADR 0041) : les blocs nuls de la graine n'ont donc
      // pas à être écrits. Sur 512 Mio dont 0,4 utile, c'est l'essentiel de l'installation.
      sauterLesBlocsNuls: true,
    });
  } catch (erreur) {
    if (erreur?.code !== undefined) throw erreur;
    throw refus(
      CODES_REFUS_COQUILLE.applicationAbsente,
      `L'application n'a pas pu être installée : ${erreur.message}`,
    );
  }
}

/**
 * OUVRE le volume NEUF, sous une clé effacée QUOI QU'IL ARRIVE.
 *
 * Elle ne l'était que sur le chemin du succès, si bien qu'un `VAULT_STORAGE_BUSY` laissait ses
 * octets en clair dans le tas du Worker : c'est le constat 5 de la revue de la PR #167, dont la
 * correction manquait ici (constat 9 de la revue de la PR #171).
 */
async function ouvrirLeVolumeNeuf({ ouvrir, cleDeVolume, nom, octets }) {
  const cle = await cleDeVolume();
  try {
    return await ouvrir({
      name: nom,
      size: octets,
      cle,
      // Le volume NAÎT sous l'identité du COFFRE, celle que l'enveloppe authentifie (#207,
      // ADR 0039) : son archive peut ainsi emporter la page de récupération qui l'ouvre ailleurs.
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      transactionnel: false,
      // #408 : la datation et le manifeste précèdent la fermeture du MÊME handle.
      // La racine de clôture ordinaire ne doit pas rendre ce journal « en service ».
      clotureParDatation: true,
      datationContinue: true,
    });
  } finally {
    cle.fill(0);
  }
}

/**
 * L'OUVREUR du volume applicatif pour la coquille : la clé vient de l'ENVELOPPE, et ne survit pas à
 * l'ouverture.
 *
 * `openVolumeForWrite` refuse d'abord le volume qui n'est pas identifié, d'un format futur ou d'une
 * autre application (`SEC-UPDATE-001`), puis ouvre sous la clé. Les octets de celle-ci sont effacés
 * dès que l'ouvreur a rendu la main : c'est FAIT, ce n'est pas GARANTI
 * (ADR 0021, décision 7).
 *
 * @param {{ cleDeVolume: () => Promise<Uint8Array> }} options
 */
export function ouvreurSousLEnveloppe({ cleDeVolume }) {
  return async ({ name, journal, expectations }) => {
    const cle = await cleDeVolume();
    try {
      return await openVolumeForWrite({ name, journal, cle, expectations });
    } finally {
      cle.fill(0);
    }
  };
}

/**
 * Budget d'un boot Rails dans la coquille. Généreux, et pour la raison du banc : un i386 émulé
 * démarre en dizaines de secondes, et `docs/quality-attributes.md` publie p95 = 125,9 s, hors
 * budget. Une borne serrée ferait échouer un démarrage pour la lenteur de la machine plutôt que
 * pour un défaut du produit.
 */
//
// Depuis #351, c'est un PLAFOND ABSOLU, et non plus le délai qui décide : un démarrage échoue d'abord
// quand le guest se TAIT (`SILENCE_MAX_MS`, `src/vm/sonde-de-demarrage.mjs`). Le plafond n'arrête
// qu'un guest qui boucle en écrivant. 300 s déclaraient en échec upkeep (Rails 8.1, PostgreSQL), qui
// aurait écouté vers 400 s sous Chrome (92 s sous le banc Node, rapport ≈ 4,3 mesuré sur le même
// boot) ; 900 s laissent plus du double. La valeur est celle que la page ANNONCE.
export const DELAI_BOOT_MS = PLAFOND_DU_DEMARRAGE_EN_SECONDES * 1000;

/**
 * Copie SUPERFICIELLE d'un objet, ne gardant que ses valeurs SIMPLES.
 *
 * C'est le cœur de la liste fermée, et la première rédaction l'avait manqué : elle nommait les
 * champs publiés mais les recopiait TELS QUELS, si bien que la profondeur et la nature de leur
 * contenu échappaient à la coquille. Le scénario de bout en bout l'a montré à la réouverture —
 * `sansCapacite` a refusé la réponse sous `VAULT_COQUILLE_CAPACITE_DANS_UN_MESSAGE`, sur un compte
 * rendu de boot qui portait, quelque part, autre chose qu'une donnée simple.
 *
 * Ce que cette fonction garantit, et que « nommer les champs » ne garantissait pas : ce qui repart a
 * une profondeur de DEUX, et ne contient que des nombres, des chaînes, des booléens et des `null`.
 * Un tampon, une vue, une fonction ou un objet imbriqué sont laissés derrière — silencieusement, et
 * c'est voulu : ce n'est pas un refus, c'est une projection.
 */
function valeursSimples(objet) {
  if (objet === null || objet === undefined || typeof objet !== "object") return null;
  const rendu = {};
  for (const [cle, valeur] of Object.entries(objet)) {
    const nature = typeof valeur;
    if (valeur === null || nature === "number" || nature === "string" || nature === "boolean") {
      rendu[cle] = valeur;
    }
  }
  return rendu;
}

/**
 * Ce que le démarrage PUBLIE sur le canal privilégié. Une liste FERMÉE en largeur ET en profondeur.
 *
 * C'est la leçon du relevé borné de la revue de la PR #166 : le compte rendu de boot porte une
 * trentaine de champs, dont le journal du guest et les observations du runtime, et les reposter en
 * bloc ferait grossir un message de la base de confiance au rythme de ce que le guest imprime. Ce
 * qui repart est ce qu'une épreuve doit pouvoir asserter, rien de plus — et chaque champ composé
 * passe par `valeursSimples`, de sorte qu'aucune structure venue du support ne franchisse le canal
 * avec une forme que personne n'a décidée.
 */
export function compteRenduPublie(rendu) {
  return {
    volume: rendu.volume,
    volumeOctets: rendu.volumeBytes,
    bootMs: rendu.bootMilliseconds,
    santeMs: rendu.healthMilliseconds,
    instantaneUtilise: rendu.usedSnapshot,
    instantane: valeursSimples(rendu.instantane),
    decomposition: valeursSimples(rendu.timeline),
    counts: valeursSimples(rendu.counts),
    generation: valeursSimples(rendu.generation),
    recuperation: valeursSimples(rendu.recuperation),
    invariantStatut: rendu.invariantHttpStatus,
    // Le STATUT du verdict, et non le verdict entier : ce que deux boots doivent rendre identique
    // est déjà publié à côté, sous `enregistrementObserve` et `pieceJointeObservee`, et un verdict
    // rendu par Rails est une structure dont la forme appartient au guest.
    invariantVerdict: valeursSimples(rendu.invariantVerdict),
    enregistrementObserve: rendu.observedRecordId,
    pieceJointeObservee: rendu.observedAttachmentSha256,
    boucleOrdonnancement: valeursSimples(rendu.boucleOrdonnancement),
    rythme: valeursSimples(rendu.rythme),
    // Un COMPTE, pas la liste : une panne de support absorbée doit se voir ; son contenu appartient
    // au diagnostic du Worker, pas au relevé.
    pannes: rendu.failures.length,
    // Le motif d'une reprise DISTRIBUÉE abandonnée pour un boot à froid (#349, ADR 0058), ou `null`.
    repliDistribue: rendu.repliDistribue ?? null,
    // Ce que le déphasage a décidé et ce que le guest a fait du schéma (#236 T2), à plat.
    miseAJour: miseAJourPubliee(rendu.miseAJourApplicative, rendu.schema),
    // La date de la dernière vérification de la version démarrée hors connexion, ou `null` (#247, D1g).
    horsConnexion: valeursSimples(rendu.horsConnexion),
    // La version servie a été REFUSÉE et c'est la version installée qui tourne (#563), ou `null`.
    distributionRefusee: valeursSimples(rendu.distributionRefusee),
  };
}

/**
 * INSTALLE si nécessaire, et TRADUIT le refus « sans manifeste » en résultat plutôt qu'en exception
 * — extrait de `demarrerLaVm` pour rester sous le plafond de fonction de #93.
 *
 * Rend soit le compte rendu BRUT de `installerSiNecessaire` (aucun champ `demarree`), soit
 * `{ demarree: false, ... }` avec la SIGNATURE (#173) que l'appelant (le Worker) publiera sur le
 * canal privilégié. Toute AUTRE exception continue de remonter telle quelle.
 */
export async function installerOuTraduireLeRefus(
  { descripteur, cleDeVolume, precharger },
  {
    installer = installerSiNecessaire,
    ouvrir = openOpfsVolume,
    preparerRuntime = prechargerPendantLInstallation,
  } = {},
) {
  const controleur = new AbortController();
  try {
    return await installer({
      descripteur,
      cleDeVolume,
      ouvrir: (options) => {
        // Le cache a déjà cédé la place au volume. Le budget du préchargement garde cette place
        // libre pendant que l'ouverture alloue le volume et que l'installation verse la graine.
        if (precharger) {
          void preparerRuntime(descripteur, controleur.signal).catch(() => {});
        }
        return ouvrir(options);
      },
    });
  } catch (erreur) {
    if (erreur?.code !== CODES_REFUS_COQUILLE.volumeApplicatifSansManifeste) throw erreur;
    return {
      demarree: false,
      motif: erreur.message,
      code: erreur.code,
      installationInterrompue: erreur.installationInterrompue ?? false,
      motifDeLaSignature: erreur.motifDeLaSignature ?? null,
    };
  } finally {
    // L'acquisition du boot prend le relais dès la fin de l'installation.
    controleur.abort();
  }
}

async function prechargerPendantLInstallation(descripteur, annulation) {
  if (globalThis.navigator?.onLine === false) return;
  const signal = AbortSignal.any([annulation, AbortSignal.timeout(ATTENTE_MAX_DU_VERROU_MS)]);
  const recuperer = (url, options) => globalThis.fetch(url, { ...options, signal });
  const runtime = await adressesDuRuntime(descripteur, { recuperer });
  signal.throwIfAborted();
  await prechargerLeRuntime(runtime, {
    instantane: runtime.instantane,
    recuperer,
    signal,
    volumeOctets: descripteur.graine.disqueOctets,
  });
}

/**
 * DÉMARRE la machine virtuelle sur le volume applicatif, et rend la poignée de fermeture.
 *
 * Elle ne contrôle PAS l'ordre : c'est le Worker de confiance qui exige un backend ouvert avant
 * d'appeler ceci (`cycle-de-vie.mjs`, `exigerLeBackend`). Elle ne contrôle pas non plus l'état — un
 * module qui déciderait à la fois de l'ordre et du boot rendrait la garde inséparable de ce qu'elle
 * garde.
 *
 * L'absence de descripteur rend `{ demarree: false }` avec son motif, jamais une exception : sur une
 * origine qui ne sert aucune application, il n'y a rien à démarrer, et ce n'est pas une panne.
 *
 * @param {{ cleDeVolume: () => Promise<Uint8Array>, reprendreParInstantane?: boolean,
 *           bootTimeoutMs?: number }} options
 */
export async function demarrerLaVm({
  cleDeVolume,
  reprendreParInstantane = true,
  bootTimeoutMs = DELAI_BOOT_MS,
  miseAJour = false,
  fragment = "",
  obtenirValeurs,
  applicationPreparee,
}) {
  const nom = NOM_DU_VOLUME_APPLICATIF;
  const depart = await lireEtPreparer({
    cleDeVolume,
    nom,
    miseAJour,
    delaiMs: bootTimeoutMs,
    fragment,
  });
  if (depart.rendu !== undefined) return depart.rendu;
  const { lu, prepare } = depart;
  const descripteur = prepare.descripteur;
  const refus = await refusSansPreparation({ applicationPreparee, nom, cleDeVolume, prepare });
  if (refus !== null) return refus;
  const installation = await installerOuTraduireLeRefus({
    descripteur,
    cleDeVolume,
    precharger: lu.distribution !== undefined && lu.horsConnexion === undefined,
  });
  if (installation.demarree === false) return installation;
  const rendu = await booterLePaquet({
    nom: NOM_DU_VOLUME_APPLICATIF,
    manifeste: descripteurDeManifeste(descripteur),
    ouvrirLeVolumeDuGuest: ouvreurSousLEnveloppe({ cleDeVolume }),
    descripteur,
    prepare,
    cleDeVolume,
    reprendreParInstantane,
    horsConnexion: lu.horsConnexion ?? null,
    distributionSignee: lu.distribution ?? null,
    installee: installation.installee === true,
    obtenirValeurs,
  });
  if (rendu.demarree === false) return rendu;
  return conclureLeDemarrage({ nom, prepare, descripteur, installation, rendu, lu });
}

/**
 * REFUSE de démarrer une application pour laquelle la page n'a pas préparé l'adresse applicative (#603,
 * ADR 0068) : ce que l'adresse sert a pu changer entre les deux, et le stockage serait celui d'une autre.
 * `undefined` est un banc sans page ; le Worker de confiance, lui, passe toujours une valeur.
 */
export async function refusSansPreparation({
  applicationPreparee,
  nom,
  cleDeVolume,
  prepare,
  lireLIdentite = lireLIdentiteDeLApplication,
}) {
  if (applicationPreparee === undefined) return null;
  const servie = prepare.descripteur.application;
  const { identite } = await lireLIdentite({ nom, cleDeVolume, servie });
  if (identite !== null && identite === applicationPreparee) return null;
  return refusDeDemarrage(CODES_REFUS_COQUILLE.stockageApplicatifNonVide, prepare);
}

/** Suit le constat du guest et assemble le résultat d'un démarrage réussi. */
async function conclureLeDemarrage({ nom, prepare, descripteur, installation, rendu, lu }) {
  // Le manifeste SUIT ce que le guest a constaté, après un boot réussi et jamais avant.
  const manifesteSuivi = await suivreLeConstat({
    nom,
    manifeste: prepare.manifeste,
    application: descripteur.application,
    constat: rendu.schema ?? null,
  });
  // Des fonctions, retirées par DESTRUCTURATION : le compte rendu franchit le canal privilégié.
  const { fermer, requeteHttp, ...compte } = rendu;
  const miseAJourApplicative = {
    ...prepare.dephasage,
    jouee: prepare.miseAJour,
    manifeste: manifesteSuivi,
  };
  // Hors connexion, la date de la dernière vérification est dite à la personne (#247, D1g).
  const horsConnexion = horsConnexionPublie(lu);
  const { version } = descripteur.application;
  const distributionRefusee = distributionRefuseePubliee({ lu, version });
  return {
    demarree: true,
    installation,
    fermer,
    requeteHttp,
    compte: { ...compte, miseAJourApplicative, horsConnexion, distributionRefusee },
  };
}

/**
 * Ce que la PAGE apprend du déphasage, après le déverrouillage et avant tout boot (#236 T2) : la
 * décision publiée, que l'accueil montre — refus, ou bloc « Mettre à jour l'application ». Rien n'est
 * écrit, rien n'est booté ; le démarrage REDÉCIDE de lui-même, la page n'est pas crue.
 *
 * `application` dit de quelle application il s'agit, et si elle est déjà installée : la page en a besoin
 * pour savoir si le stockage de l'adresse applicative est le sien (#603, ADR 0068).
 */
export async function dephasagePourLaPage(options = {}) {
  const constat = { nom: NOM_DU_VOLUME_APPLICATIF, ...options };
  const decision = await constaterPourLaPage(constat);
  const application = await lireLIdentiteDeLApplication({
    nom: constat.nom,
    cleDeVolume: constat.cleDeVolume,
    servie: decision.servie,
    magasin: constat.distribution?.magasin ?? constat.magasin,
    lireManifeste: constat.lireManifeste,
  });
  return { ...decision, application };
}
