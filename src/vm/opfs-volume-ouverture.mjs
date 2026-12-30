// OUVERTURE d'un volume OPFS, et RÉCUPÉRATION de sa dernière génération (#6, #16, ADR 0014 ;
// #18, ADR 0016).
//
// C'est le seul chemin admis vers un `OpfsBlockBackend` : le constructeur ne garantit ni géométrie
// ni exclusivité, et l'ouverture est précisément la suite de gestes qui les établit — réserver le
// nom, saisir le handle, lire l'en-tête v3 ou le poser si le volume naît, confronter la géométrie
// déclarée à celle du fichier, importer la clé de volume, puis ouvrir le journal voisin et récupérer.
//
// La règle qui traverse tout le module : **chaque refus survenant APRÈS l'ouverture rend ce qu'il a
// pris.** Un handle non rendu laisserait le fichier verrouillé par un volume que personne ne
// détient, et le nom occupé par un backend que personne ne peut fermer.
//
// ## Deux tailles, et il ne faut jamais les confondre
//
// La taille LOGIQUE est celle que v86 voit et que le manifeste déclare. La taille SUPPORT est celle
// du fichier : l'en-tête v3, la région d'authentification, puis la charge. `size()` du backend rend
// la première ; le contrôle de géométrie confronte la seconde. Les confondre ferait croire à v86
// qu'il dispose de 6,64 % de disque en plus, c'est-à-dire de secteurs qui sont des sceaux.

import { SECTOR_SIZE, assertBlockGeometry, isBlockGeometry } from "./block-geometry.mjs";
import { BlockJournal } from "./block-journal.mjs";
import { exigerCleDeVolume } from "./cle-de-volume.mjs";
import { createFaultPlan } from "./fault-plan.mjs";
import {
  FORMAT_VOLUME_V5,
  decoderEnTeteV5,
  encoderEnTeteV5,
  porteEnTeteV5,
  refuserV5,
} from "./generation-v5-format.mjs";
import { ouvrirVolumeV5, refuserNaissanceV4SousTemoinV5 } from "./generation-v5-opfs.mjs";
import { abandonHandle, retirerVoisinsOrphelins } from "./generation-voisins-orphelins.mjs";
import { OpfsBlockBackend } from "./opfs-block-backend.mjs";
import { installerGenerationOuFermer, ouvrirGeneration } from "./opfs-generation-voisins.mjs";
import { MOTIFS_DE_RACINE_INITIALE, autorisationSansRacine } from "./opfs-racine-initiale.mjs";
import { toStorageError, writeCountFailure } from "./opfs-error-mapping.mjs";
import { openOpfsSyncAccess } from "./opfs-sync-access.mjs";
import { assertVolumeLibre, reserverVolume } from "./opfs-volume-registry.mjs";
import { Scellement } from "./scellement.mjs";
import { STORAGE_ERROR_CODES, StorageError, geometryMismatch } from "./storage-errors.mjs";
import {
  EN_TETE_OCTETS,
  FORMAT_VOLUME_V3,
  FORMAT_VOLUME_V4,
  MARQUEUR_SCELLEMENT_COMPLET,
  SCELLEMENT_COMPLET_OFFSET,
  decoderEnTeteV4,
  dispositionDuVolume,
  encoderEnTeteV4,
  versionDEnTeteDeVolume,
  identifiantVolumeEnTexte,
  nouvelIdentifiantDeVolume,
} from "./volume-chiffre-format.mjs";

// Un lot OPFS écrit jusqu'à 1 Mio de charge et les sceaux correspondants en deux appels.
// VolumeChiffre garde le scellement par secteur et cède la main entre les lots.
const SECTEURS_PAR_LOT_OPFS = (1024 * 1024) / SECTOR_SIZE;

// Seul cet ouvreur peut attribuer la capacité ; aucun export ne permet de la fabriquer.
const creationsContinues = new WeakMap();

export function creationContinue(backend) {
  return creationsContinues.has(backend);
}
export function prendreCreationContinue(backend) {
  const options = creationsContinues.get(backend);
  creationsContinues.delete(backend);
  return options;
}

/** Lit le premier secteur du fichier : l'en-tête v3, ou ce qui prétend l'être. */
function lireEnTete(handle, name) {
  const octets = new Uint8Array(EN_TETE_OCTETS);
  const lus = handle.read(octets, { at: 0 });
  if (lus !== EN_TETE_OCTETS) {
    throw geometryMismatch(name, {
      observed: lus,
      expected: EN_TETE_OCTETS,
      reason: "Le fichier ne rend pas son en-tête v3 entier ; il n'est pas ouvert.",
    });
  }
  return octets;
}

/** Confronte l'en-tête existant, la géométrie du support et les attentes du manifeste. */
function dispositionExistante({
  name,
  handle,
  declared,
  observed,
  identifiantVolume,
  formatVersion,
}) {
  const octets = lireEnTete(handle, name);
  const version = porteEnTeteV5(octets) ? FORMAT_VOLUME_V5 : FORMAT_VOLUME_V4;
  const lu = version === FORMAT_VOLUME_V5 ? decoderEnTeteV5(octets) : decoderEnTeteV4(octets);
  if (!lu.valide) {
    throw geometryMismatch(name, {
      observed,
      expected: null,
      reason: `${lu.raison} ${raisonDUnEnTeteRefuse(octets)}`,
    });
  }
  if (formatVersion !== undefined && formatVersion !== version) {
    throw refuserV5(name, "L'en-tête ne correspond pas au format demandé.");
  }
  if (!lu.enTete.scellementComplet) throw creationInachevee(name, observed);
  const disposition = dispositionDuVolume(lu.enTete.tailleLogique);
  if (observed !== disposition.tailleSupport) {
    throw geometryMismatch(name, {
      observed,
      expected: disposition.tailleSupport,
      reason: "Le fichier ne fait pas la taille que son propre en-tête impose.",
    });
  }
  if (declared !== undefined && declared !== disposition.tailleLogique) {
    throw geometryMismatch(name, {
      observed: disposition.tailleLogique,
      expected: declared,
      reason: "Un volume existant n'est jamais retaillé en silence ; exporter puis migrer.",
    });
  }
  const surLeDisque = identifiantVolumeEnTexte(lu.enTete.identifiantVolume);
  // L'identité déclarée doit concorder avec le localisateur avant tout accès authentifié.
  if (identifiantVolume !== undefined && identifiantVolume !== surLeDisque) {
    throw new StorageError(
      STORAGE_ERROR_CODES.identiteVolume,
      `Volume « ${name} » refusé : son en-tête v3 porte l'identifiant ${surLeDisque}, le manifeste en déclare un autre. Aucun octet n'est lu.`,
      { volume: name, surLeDisque, declare: identifiantVolume },
    );
  }
  return { disposition, identifiantVolume: surLeDisque, formatVersion: version };
}

/**
 * Refus d'un volume dont la CRÉATION n'a pas abouti.
 *
 * Le remède nommé est le seul qui soit vrai. « Restaurer une sauvegarde » — ce que le refus de
 * sceau proposait — envoie chercher la sauvegarde d'un volume qui n'a jamais servi.
 *
 * **Pourquoi ce volume n'est PAS re-scellé automatiquement**, alors que ce serait sans perte : la
 * marque vit dans l'en-tête, qui n'est pas authentifié. Un re-scellement automatique donnerait à
 * quiconque peut effacer huit octets du fichier le moyen de faire écraser tout le volume par des
 * zéros scellés — c'est-à-dire de le détruire par un geste que rien ne distingue d'une réparation.
 * Le refus, lui, ne laisse à cet adversaire qu'un déni de service qu'il avait déjà.
 */
function creationInachevee(name, observed) {
  return new StorageError(
    STORAGE_ERROR_CODES.volumeIncomplet,
    `Volume « ${name} » refusé : sa création n'est pas allée jusqu'au bout — l'en-tête est posé, mais le scellement initial ne s'est jamais achevé. Ce fichier n'a jamais porté de données : le remède est de le supprimer et de le recréer, pas de restaurer une sauvegarde. Aucun octet n'est lu.`,
    { volume: name, observed },
  );
}

/** Résout la disposition d'un volume qui NAÎT. Sa taille logique est celle qu'on déclare. */
function dispositionNeuve({ name, declared, identifiantVolume }) {
  if (declared === undefined) {
    throw geometryMismatch(name, {
      observed: 0,
      expected: null,
      reason: "Volume absent ou vide et aucune géométrie déclarée : rien à ouvrir.",
    });
  }
  if (!isBlockGeometry(declared)) {
    throw geometryMismatch(name, {
      observed: 0,
      expected: declared,
      reason: `La taille déclarée n'est pas un multiple de ${SECTOR_SIZE} octets.`,
    });
  }
  return {
    disposition: dispositionDuVolume(declared),
    identifiantVolume: identifiantVolume ?? nouvelIdentifiantDeVolume(),
  };
}

/**
 * DIT ce qu'un en-tête refusé est, quand on peut le dire, et ce qu'il faut en faire.
 *
 * Un volume v3 présenté à un produit v4 n'est pas un fichier abîmé : c'est un volume qui demande sa
 * MIGRATION, et la lui refuser sans le nommer enverrait l'exploitant chercher une sauvegarde. Le
 * fichier n'est pas lu pour autant — **un volume v3 n'est JAMAIS lu par le produit v4 en lecture
 * directe** (ADR 0033, décision 5, point 2) : on nomme, on refuse, et c'est la migration qui ouvre.
 */
export function raisonDUnEnTeteRefuse(octets) {
  const version = versionDEnTeteDeVolume(octets);
  if (version === FORMAT_VOLUME_V3) {
    return `Ce fichier est un volume au format v${FORMAT_VOLUME_V3}. Il ne s'ouvre pas ici : depuis #182, un volume v${FORMAT_VOLUME_V3} n'est lu que par la MIGRATION, qui rescelle chaque secteur sous la clé du domaine « volume » de la v${FORMAT_VOLUME_V4}. Le remède est de migrer, jamais de restaurer.`;
  }
  return `Le manifeste d'un volume antérieur au format v${FORMAT_VOLUME_V3} se lit encore, mais son fichier ne s'ouvre pas ici — il n'a pas de région d'authentification — et il n'a de chemin vers v${FORMAT_VOLUME_V4} que par la chaîne de migration.`;
}

/** Alloue le fichier à sa taille support et y pose l'en-tête v4. Le scellement vient après. */
function poserEnTete(handle, name, disposition, identifiantVolume, formatVersion) {
  handle.truncate(disposition.tailleSupport);
  const encoder = formatVersion === FORMAT_VOLUME_V5 ? encoderEnTeteV5 : encoderEnTeteV4;
  const entete = encoder({
    tailleLogique: disposition.tailleLogique,
    identifiantVolume,
  });
  // Une valeur de retour est INTERPRÉTÉE, jamais comparée à la va-vite (#73) : un support qui rend
  // `FILE_ERROR_NO_SPACE` casté en non signé n'a pas écrit un en-tête trop court, il n'a rien
  // écrit — et « manque de place » n'appelle pas le même remède que « géométrie incohérente ».
  const echec = writeCountFailure(handle.write(entete, { at: 0 }), {
    requested: EN_TETE_OCTETS,
    volume: name,
    offset: 0,
    operation: "write-header",
  });
  if (echec !== null) throw echec;
  handle.flush();
}

/**
 * Pose l'en-tête d'un volume qui naît, et REND le handle si la pose échoue.
 *
 * C'est le premier geste qui ÉCRIT, et il vient délibérément après le contrôle de la clé : un
 * volume qu'on ne saura pas sceller ne doit pas laisser derrière lui un fichier alloué à sa taille
 * support et porteur d'un en-tête.
 */
function poserEnTeteOuRendre(handle, name, disposition, identifiantVolume) {
  try {
    poserEnTete(handle, name, disposition, identifiantVolume);
  } catch (cause) {
    throw abandonHandle(
      handle,
      name,
      toStorageError(cause, { operation: "allocate", volume: name }),
    );
  }
}

/**
 * Pose la marque de SCELLEMENT COMPLET, et la matérialise.
 *
 * Huit octets écrits dans la réserve de l'en-tête déjà allouée, puis une barrière. Ce geste est le
 * DERNIER de la création, et c'est tout son intérêt : tant qu'il n'a pas eu lieu, le fichier se
 * relit comme une création inachevée. Une coupure entre le scellement et cette marque refuse un
 * volume pourtant complet — un faux refus, sans perte, contre un faux succès qui coûtait le volume.
 */
function marquerScellementComplet(handle, name) {
  const echec = writeCountFailure(
    handle.write(MARQUEUR_SCELLEMENT_COMPLET, { at: SCELLEMENT_COMPLET_OFFSET }),
    {
      requested: MARQUEUR_SCELLEMENT_COMPLET.byteLength,
      volume: name,
      offset: SCELLEMENT_COMPLET_OFFSET,
      operation: "write-seal-mark",
    },
  );
  if (echec !== null) throw echec;
  handle.flush();
}

/**
 * SAISIT le support : handle exclusif, en-tête v3 LU, géométrie confrontée. L'ouvreur peut être le
 * vrai OPFS, qui rend déjà des erreurs typées, ou un double qui rend des `DOMException` brutes : les
 * deux passent par la même traduction. Chaque refus survenant APRÈS l'ouverture rend le handle, sans
 * quoi le fichier resterait verrouillé par un volume que personne ne détient.
 *
 * Elle n'écrit RIEN, pas même l'en-tête d'un volume qui naît : la pose est faite par l'appelant,
 * après le contrôle de la clé. Voir `poserEnTeteOuRendre`.
 */
async function saisirSupport({
  name,
  size,
  identifiantVolume,
  openHandle,
  formatVersion,
  nouveauSeulement,
}) {
  let handle;
  try {
    handle = await openHandle(name);
  } catch (cause) {
    throw toStorageError(cause, { operation: "open", volume: name });
  }

  let observed;
  try {
    observed = handle.getSize();
  } catch (cause) {
    throw abandonHandle(handle, name, toStorageError(cause, { operation: "size", volume: name }));
  }

  const naissance = observed === 0;
  let resolue;
  try {
    if (nouveauSeulement && !naissance) {
      throw refuserV5(name, "La destination existe déjà.", STORAGE_ERROR_CODES.busy);
    }
    resolue = naissance
      ? {
          ...dispositionNeuve({ name, declared: size, identifiantVolume }),
          formatVersion: formatVersion ?? FORMAT_VOLUME_V4,
        }
      : dispositionExistante({
          name,
          handle,
          declared: size,
          observed,
          identifiantVolume,
          formatVersion,
        });
  } catch (error) {
    throw abandonHandle(handle, name, error);
  }

  return { handle, ...resolue, naissance };
}

/**
 * Scelle ENTIÈREMENT un volume qui vient de naître, secteurs de zéros compris.
 *
 * « Un secteur jamais écrit n'existe pas en v3 » (ADR 0015) : si la région d'authentification était
 * à zéro pour un secteur vierge, il suffirait de la zéroter pour faire lire un secteur comme blanc.
 * Le coût est un scellement par secteur, mesuré dans `docs/quality-attributes.md`, et il se paie une
 * fois — à la création.
 */
async function scellerLeVolumeNeuf(backend, name) {
  try {
    await backend.chiffre.scellerTout(0, { secteursParTour: SECTEURS_PAR_LOT_OPFS });
    await backend.barriereSupportBrute();
  } catch (cause) {
    await backend.close().catch(() => {});
    throw toStorageError(cause, { operation: "seal-volume", volume: name });
  }
}

/**
 * POSE la marque `VLTSEAL1`, DERNIER geste de la création (§ 7.1).
 *
 * Elle vient APRÈS la barrière des sceaux — une marque posée avant attesterait d'un état qui n'est
 * peut-être jamais arrivé jusqu'au disque — et, depuis #181, APRÈS la RACINE INITIALE : la création
 * a gagné un geste, et la marque reste le dernier. Une coupure entre les deux laisse un volume
 * refusé par `VAULT_STORAGE_VOLUME_INCOMPLET`, c'est-à-dire un faux refus sans perte, contre un faux
 * succès qui coûterait le volume.
 */
async function marquerLaCreationAchevee(backend, name, handle) {
  try {
    marquerScellementComplet(handle, name);
  } catch (cause) {
    await backend.close().catch(() => {});
    throw toStorageError(cause, { operation: "seal-mark", volume: name });
  }
}

/**
 * Ce que cette ouverture a le droit de faire d'un volume SANS RACINE (#181).
 *
 * `tientLeFichier` dit ce que l'autorisation peut croire sans rien vérifier : une NAISSANCE vient
 * d'allouer et de sceller ce fichier sous CETTE exclusivité. Une datation de création, non — le
 * versement l'a relâché avant elle, et c'est `empreinteVersee` qui relie les deux gestes (revue de
 * sécurité de la PR #184, constat 1).
 */
function autorisationDeCetteOuverture({
  saisi,
  creation,
  name,
  backend,
  cle,
  openHandle,
  empreinteVersee,
}) {
  return autorisationSansRacine({
    name,
    motif: saisi.naissance ? MOTIFS_DE_RACINE_INITIALE.creation : creation,
    backend,
    cle,
    openHandle,
    empreinteVersee,
    tientLeFichier: saisi.naissance,
  });
}

async function tenirLaClotureHorsTransaction(backend, options, clotureParDatation) {
  let magasin;
  try {
    magasin = await ouvrirGeneration(options);
  } catch (cause) {
    await backend.close().catch(() => {});
    throw cause;
  }
  // Un VERSEMENT rend le magasin tout de suite : sa racine INITIALE est écrite, et `daterLaCreation`
  // est sa clôture. Toute autre session le TIENT.
  if (clotureParDatation) {
    magasin.close();
    return;
  }
  // Le magasin n'est PAS installé : voir `etablirLaGeneration`. Il est tenu pour la clôture, et
  // c'est `backend.close()` qui le refermera — y compris si la session ne scelle rien, auquel cas
  // la clôture n'écrit aucune racine.
  backend.installerClotureHorsTransaction(magasin);
}

/**
 * Saisit le support, EXIGE la clé, REVALIDE sous le handle (`sousLeHandle`, #311), puis alloue si le
 * volume naît. L'ordre est le sujet.
 *
 * L'en-tête est lu avant que la clé ne soit exigée, et c'est un diagnostic : un fichier d'un format
 * antérieur n'a pas besoin d'une clé pour qu'on sache qu'il ne s'ouvre pas ici, et lui répondre
 * « aucune clé de volume n'a été remise » désignait un remède qui n'était pas le sien.
 *
 * Rien n'est ÉCRIT tant que la clé n'est pas là : un volume qu'on ne saura pas sceller ne doit pas
 * laisser derrière lui un fichier alloué et porteur d'un en-tête. Rien n'est rendu de la charge non
 * plus — seul l'en-tête est lu, et il est un localisateur.
 *
 * À la naissance, les voisins ORPHELINS sont retirés ici, AVANT tout le reste (#145) : c'est avant
 * ce point que `installerGenerationOuFermer` ouvrirait `.gen` et `.temoin`, et un témoin périmé lu
 * après ce point ferait refuser un volume qui vient de naître.
 */
async function saisirLireEtAllouer({
  name,
  size,
  cle,
  identifiantVolume,
  openHandle,
  sousLeHandle,
  formatVersion,
  nouveauSeulement,
}) {
  const saisi = await saisirSupport({
    name,
    size,
    identifiantVolume,
    openHandle,
    formatVersion,
    nouveauSeulement,
  });
  try {
    exigerCleDeVolume(name, cle);
    // Le crochet de #311 : l'appelant REVALIDE sa clé SOUS le handle, avant la première écriture et
    // avant tout accès authentifié. Un refus rend le handle comme n'importe quel autre.
    await sousLeHandle?.();
  } catch (refus) {
    throw abandonHandle(saisi.handle, name, refus);
  }
  if (!saisi.naissance || saisi.formatVersion === FORMAT_VOLUME_V5) {
    return { ...saisi, voisinsRetires: Object.freeze([]) };
  }
  try {
    await refuserNaissanceV4SousTemoinV5(name, openHandle);
  } catch (refus) {
    throw abandonHandle(saisi.handle, name, refus);
  }
  poserEnTeteOuRendre(saisi.handle, name, saisi.disposition, saisi.identifiantVolume);
  let voisinsRetires;
  try {
    voisinsRetires = await retirerVoisinsOrphelins(name, openHandle);
  } catch (refus) {
    throw abandonHandle(saisi.handle, name, refus);
  }
  return { ...saisi, voisinsRetires };
}

/** Assemble le backend : taille LOGIQUE d'un côté, disposition du support de l'autre. */
function construireBackend({ name, saisi, scellement, journal, faults, flushDelay }) {
  return new OpfsBlockBackend({
    name,
    handle: saisi.handle,
    size: saisi.disposition.tailleLogique,
    disposition: saisi.disposition,
    scellement,
    journal,
    faults,
    flushDelay,
    voisinsRetires: saisi.voisinsRetires,
    naissance: saisi.naissance,
  });
}

function optionsDOuverture({
  name = "vault",
  size,
  cle,
  identifiantVolume,
  journal = new BlockJournal(),
  faults = createFaultPlan(),
  fautesFraicheur = createFaultPlan(),
  flushDelay = 0,
  openHandle = openOpfsSyncAccess,
  transactionnel = true,
  creation = null,
  empreinteVersee = null,
  scellementsReportes = null,
  seuilPointDeControle,
  clotureParDatation = false,
  sousLeHandle = null,
  datationContinue = false,
  formatVersion,
  nouveauSeulement = false,
  initialiser = null,
} = {}) {
  return {
    name,
    size,
    cle,
    identifiantVolume,
    journal,
    faults,
    fautesFraicheur,
    flushDelay,
    openHandle,
    transactionnel,
    creation,
    empreinteVersee,
    scellementsReportes,
    seuilPointDeControle,
    clotureParDatation,
    sousLeHandle,
    datationContinue,
    formatVersion,
    nouveauSeulement,
    initialiser,
  };
}

function verifierOptions({ name, size, formatVersion, initialiser, nouveauSeulement }) {
  assertVolumeLibre(name);
  if (size !== undefined) assertBlockGeometry(size);
  if (
    formatVersion !== undefined &&
    formatVersion !== FORMAT_VOLUME_V4 &&
    formatVersion !== FORMAT_VOLUME_V5
  ) {
    throw new RangeError(`Format de volume inconnu : ${formatVersion}.`);
  }
  if (initialiser !== null && (formatVersion !== FORMAT_VOLUME_V5 || !nouveauSeulement)) {
    throw new TypeError("L'initialisation exige une destination v5 neuve.");
  }
}

/**
 * Ouvre un volume OPFS en exclusivité. `size` fixe la géométrie logique à la naissance et
 * doit concorder avec l'en-tête à la réouverture. `sousLeHandle` revalide la clé et le contexte
 * après la prise du handle, avant tout accès authentifié ou toute écriture.
 *
 * `formatVersion` impose le format attendu et choisit celui d'une naissance. `initialiser`
 * permet de verser une restauration ou une migration sous le handle exclusif d'une destination
 * v5 neuve. La marque de fin est posée après sa dernière barrière et son point de contrôle.
 */
export async function openOpfsVolume(options) {
  const ouverture = optionsDOuverture(options);
  verifierOptions(ouverture);
  const saisi = await saisirLireEtAllouer(ouverture);
  const backend =
    saisi.formatVersion === FORMAT_VOLUME_V5
      ? await ouvrirVolumeV5(saisi, ouverture, {
          preparer: () =>
            poserEnTete(
              saisi.handle,
              ouverture.name,
              saisi.disposition,
              saisi.identifiantVolume,
              FORMAT_VOLUME_V5,
            ),
          marquer: (backend) => marquerLaCreationAchevee(backend, ouverture.name, saisi.handle),
        })
      : await ouvrirVolumeV4(saisi, ouverture);
  reserverVolume(ouverture.name, backend);
  return backend;
}

async function ouvrirVolumeV4(saisi, options) {
  const {
    name,
    cle,
    openHandle,
    seuilPointDeControle,
    journal,
    faults,
    flushDelay,
    scellementsReportes,
    fautesFraicheur,
    transactionnel,
    creation,
    empreinteVersee,
    clotureParDatation,
    datationContinue,
  } = options;
  const scellement = await scellementDeLaSession(saisi, cle, scellementsReportes);
  const backend = construireBackend({ name, saisi, scellement, journal, faults, flushDelay });
  if (saisi.naissance) await scellerLeVolumeNeuf(backend, name);
  await etablirLaGeneration(backend, {
    name,
    saisi,
    scellement,
    cle,
    openHandle,
    seuilPointDeControle,
    fautesFraicheur,
    transactionnel,
    creation,
    empreinteVersee,
    clotureParDatation,
    datationContinue,
  });

  // La MARQUE en dernier, et depuis #181 après la racine initiale : la création a gagné un geste, et
  // `VLTSEAL1` reste celui qui la clôt.
  if (saisi.naissance) await marquerLaCreationAchevee(backend, name, saisi.handle);

  return backend;
}

/**
 * Le SCELLEMENT de la session : la clé du volume, sa version de format, et les compteurs REPORTÉS.
 *
 * Les compteurs valent zéro par défaut et ne sont repris d'une racine qu'à la récupération. Un
 * report EXPLICITE n'existe que pour la datation d'une création, qui reçoit de son versement un
 * compte que nulle racine ne porte encore (revue de format de la PR #186, constat 2).
 */
function scellementDeLaSession(saisi, cle, scellementsReportes) {
  return Scellement.ouvrir({
    volume: saisi.identifiantVolume,
    cleOctets: cle,
    formatVersion: FORMAT_VOLUME_V4,
    scellementsCumulesVolume: scellementsReportes?.volume ?? 0,
    scellementsCumulesJournal: scellementsReportes?.journal ?? 0,
  });
}

/**
 * Établit la génération v4. Hors transaction, le magasin reste tenu pour publier les compteurs
 * et l'empreinte sans détourner les écritures directes. Voir ADR 0033 et ADR 0036.
 */
async function etablirLaGeneration(backend, options) {
  const {
    name,
    saisi,
    scellement,
    openHandle,
    seuilPointDeControle,
    fautesFraicheur,
    transactionnel,
    clotureParDatation,
    datationContinue,
  } = options;
  const generation = {
    name,
    size: saisi.disposition.tailleLogique,
    backend,
    scellement,
    openHandle,
    seuilPointDeControle,
    fautesFraicheur,
    sansRacine: autorisationDeCetteOuverture({ ...options, backend }),
  };
  if (transactionnel) return installerGenerationOuFermer(backend, generation);
  // Hors transaction, la fraîcheur n'est PAS confrontée — elle ne l'a jamais été sur ce chemin, et
  // la confronter a été RÉFUTÉ par exécution : le Worker qui tient le volume de coquille peut être
  // tué à tout instant (geste « Verrouiller », ADR 0031), donc sans écrire de racine de clôture,
  // donc en laissant une région périmée que l'ouverture suivante refuserait. Voir
  // `#confronterLaFraicheur` dans `generation-store.mjs`. La clôture, elle, la RÉTABLIT.
  generation.confronterLaFraicheur = false;
  // Le VERSEMENT (chemin 2) est le seul à ne PAS clore par une racine, et il le DÉCLARE : il écrit
  // le fichier entier puis se fait DATER par `daterLaCreation`, qui est sa clôture — elle publie le
  // compte versé et écarte le journal de création. Une racine écrite ici lui ferait trouver un
  // journal « en service » qu'elle refuserait de dater. Toute autre session hors transaction clôt,
  // naissance comprise : une naissance qui écrit puis se ferme sans clore laisserait une empreinte
  // de région périmée, et sa PROPRE réouverture la refuserait.
  await tenirLaClotureHorsTransaction(backend, generation, clotureParDatation);
  if (saisi.naissance && clotureParDatation && datationContinue) {
    creationsContinues.set(backend, generation);
  }
}
