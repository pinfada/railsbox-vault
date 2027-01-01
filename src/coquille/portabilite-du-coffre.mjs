// SAUVEGARDER, RESTAURER, RÉVOQUER depuis la coquille : les DÉCISIONS (#207, ADR 0039).
//
// Le Worker de confiance ne fait qu'appeler ce module (`public/portabilite-du-worker.mjs`). Tout ce
// qui tranche — dans quel état se trouve l'emplacement, ce qu'un geste exige, ce qu'une révocation a
// retiré — est ici, en fonctions pures dont les primitives de support sont INJECTÉES : c'est ce qui
// les rend mutables par `tools/muter-gardes-coquille.mjs` sans navigateur, pour le motif exact des
// gardes de #161.
//
// ## Ce que ce module ne fait pas
//
// Il n'écrit, ne lit ni ne chiffre aucun octet de volume. L'archive est écrite par `writeArchive`,
// vérifiée et versée par `importArchive`, la révocation faite par `revoquerToutSauf` : `src/vm/` est
// APPELÉ, jamais réécrit. Ce module décide seulement quand ils sont appelés, et ce qui en est dit.

import { CODES_REFUS_COQUILLE } from "./refus-de-coquille.mjs";
import { TYPES_PRIVILEGIES } from "./contrat-de-messages.mjs";
import { IDENTIFIANT_DU_COFFRE, VOLUME_DE_LA_COQUILLE } from "./identites-du-coffre.mjs";
import { NOM_DU_VOLUME_APPLICATIF } from "./application-de-reference.mjs";
import { MOYENS_SERVIS } from "./moyens-de-deverrouillage.mjs";
import { OCTET_DOMAINE_RECUPERATION } from "../vm/enveloppe/cle-de-racine.mjs";
import {
  PAGE_OCTETS,
  TAILLE_FICHIER_ENVELOPPE,
  decoderPage,
} from "../vm/enveloppe/fichier-enveloppe.mjs";
import {
  ARCHIVE_MAGIC,
  CONSISTENCY_KINDS,
  PREAMBLE_BYTES,
  hasArchiveMagic,
} from "../vm/volume-export.mjs";
import {
  EN_TETE_OCTETS,
  FORMAT_VOLUME_COURANT,
  decoderEnTeteDeVolume,
  identifiantVolumeEnTexte,
} from "../vm/volume-chiffre-format.mjs";
import {
  enveloppeSidecarName,
  generationJournalName,
  instantaneSidecarName,
  manifestSidecarName,
  migrationJournalName,
  temoinSequenceName,
  voisinsDunVolume,
} from "../vm/opfs-sync-access.mjs";
import { isManifestError, MANIFEST_ERROR_CODES } from "../vm/manifest-errors.mjs";
import { parseManifest } from "../vm/volume-manifest.mjs";

/** Le voisin qui porte l'enveloppe du coffre. Le Worker de confiance le lit, et nul autre. */
export const ENVELOPPE_DU_COFFRE = enveloppeSidecarName(VOLUME_DE_LA_COQUILLE);

/** Le nom du fichier OPFS où la sauvegarde s'écrit avant d'être rendue à la page. */
export const FICHIER_DE_SAUVEGARDE = "coquille-sauvegarde";

/**
 * Les ÉTATS d'un emplacement, tels que la coquille les constate AVANT tout geste de portabilité ou
 * de déverrouillage. Chacun a UNE cause, et un refus qui ne nomme qu'elle.
 */
export const ETATS_DE_L_EMPLACEMENT = Object.freeze({
  /** Aucun fichier du coffre, hormis le fichier vide que la prise du verrou peut laisser. */
  vide: "vide",
  /** Un coffre de cette version : il s'ouvre, il se sauvegarde, on ne restaure pas par-dessus. */
  coffre: "coffre",
  /** Un coffre créé avant l'ADR 0039 : son volume `coquille` porte l'ancienne identité. Refusé. */
  anterieur: "anterieur",
  /**
   * Un disque dont le manifeste ne déclare pas le volume `application` d'un coffre de la coquille —
   * un autre identifiant, ou un format qu'elle n'écrit pas. Ni installé ni restauré par elle :
   * refusé (revue de la PR #208, constat 5).
   */
  disqueDUnAutreCoffre: "disque-d-un-autre-coffre",
  /**
   * Un coffre restauré, SERVI depuis, dont le manifeste s'est perdu : la signature d'une restauration
   * coupée, plus une trace de service. Refusé, jamais réparé — la réparation effacerait ce qui a été
   * écrit depuis (revue de la PR #208, constat 6).
   */
  coffreServiSansManifeste: "coffre-servi-sans-manifeste",
  /** Des fichiers du coffre sont présents mais son enveloppe manque. On les conserve. */
  enveloppeManquante: "enveloppe-manquante",
  /** Une restauration COUPÉE : le disque est là, le coffre n'est pas né. Le même geste répare. */
  restaurationInterrompue: "restauration-interrompue",
});

/**
 * La COHÉRENCE que la sauvegarde déclare, et le point de contrôle qui la tient (ADR 0039, déc. 3).
 *
 * L'archive est lue sous le handle EXCLUSIF, APRÈS que l'application a été arrêtée — la machine
 * virtuelle éteinte, l'instantané capturé, le volume fermé par `close()` qui attend toute E/S déjà
 * acceptée — et après que `ouvrirPourExport` a rejoué la dernière génération validée. Aucune
 * écriture de Rails n'est en vol : c'est le point, et `handle-exclusif` est ce qu'il garantit.
 */
export const COHERENCE_DE_LA_SAUVEGARDE = Object.freeze({
  kind: CONSISTENCY_KINDS.exclusiveHandle,
  detail:
    "application arrêtée (VM éteinte, volume fermé), dernière génération rejouée, lecture sous le handle OPFS exclusif du Worker de confiance",
});

/**
 * CONSTATE l'état de l'emplacement, sans rien créer ni rien écrire.
 *
 * @param {{ observer: (nom: string) => Promise<{ present: boolean, size: number }>,
 *           lireEnTete: (nom: string) => Promise<Uint8Array | null>,
 *           lireVoisin: (nom: string) => Promise<Uint8Array | null> }} primitives
 * @returns {Promise<string>} une valeur de `ETATS_DE_L_EMPLACEMENT`
 */
export async function constaterLEmplacement({ observer, lireEnTete, lireVoisin }) {
  const enveloppe = await observer(ENVELOPPE_DU_COFFRE);
  const disque = (await observer(NOM_DU_VOLUME_APPLICATIF)).present;
  // Un fichier de taille NULLE n'est pas un volume : un volume né porte toujours son en-tête, et
  // `openOpfsSyncAccess` CRÉE le fichier qu'il ouvre — le verrou d'une restauration ou d'une création
  // (#311, C5), ou l'échec d'une ouverture, en laisse un vide. Le compter ferait lire une restauration
  // interrompue, et refuser la création, là où il n'y a rien.
  const observeCoquille = await observer(VOLUME_DE_LA_COQUILLE);
  const coquille = observeCoquille.present && observeCoquille.size > 0;
  const manifeste = await manifesteLisible(lireVoisin);

  if (coquille && (await volumeCoquilleAnterieur(lireEnTete)))
    return ETATS_DE_L_EMPLACEMENT.anterieur;
  if (manifeste !== null && !declareLeVolumeDuCoffre(manifeste)) {
    return ETATS_DE_L_EMPLACEMENT.disqueDUnAutreCoffre;
  }
  if (manifeste !== null) {
    return enveloppe.present
      ? ETATS_DE_L_EMPLACEMENT.coffre
      : ETATS_DE_L_EMPLACEMENT.enveloppeManquante;
  }
  if (!enveloppe.present) return constaterSansEnveloppe({ observer, disque, coquille });
  if (!disque || enveloppe.size > TAILLE_FICHIER_ENVELOPPE) return ETATS_DE_L_EMPLACEMENT.coffre;

  const octets = enveloppe.size === 0 ? new Uint8Array(0) : await lireVoisin(ENVELOPPE_DU_COFFRE);
  if (octets?.byteLength !== enveloppe.size) return ETATS_DE_L_EMPLACEMENT.coffre;
  if (porteLaPageDUneRestauration(octets)) {
    return coquille || (await uneTraceDeServiceEstPresente(observer))
      ? ETATS_DE_L_EMPLACEMENT.coffreServiSansManifeste
      : ETATS_DE_L_EMPLACEMENT.restaurationInterrompue;
  }
  // Dès qu'une page entière tient dans le fichier, on garde les clés en cas de doute, y compris
  // si cette page ne se lit pas. Un fichier plus court ne contient aucune page utilisable.
  if (octets.byteLength >= PAGE_OCTETS) return ETATS_DE_L_EMPLACEMENT.coffre;
  return constaterSansEnveloppe({ observer, disque, coquille });
}

/** Distingue les fichiers laissés par une restauration coupée des données à conserver. */
async function constaterSansEnveloppe({ observer, disque, coquille }) {
  // Une réparation peut retirer l'enveloppe et laisser un manifeste vide. Seul un manifeste
  // qui contient des octets empêche la reprise, même si on ne sait pas les lire.
  if (await unFichierNonVide(observer, [MANIFESTE_DU_DISQUE])) {
    return ETATS_DE_L_EMPLACEMENT.enveloppeManquante;
  }
  if (await unFichierNonVide(observer, TRACES_DE_SERVICE)) {
    return ETATS_DE_L_EMPLACEMENT.enveloppeManquante;
  }
  if (disque && coquille) return ETATS_DE_L_EMPLACEMENT.enveloppeManquante;
  // À côté d'un disque, la présence d'une trace de service suffisait déjà à protéger
  // le volume de la réparation. Un journal ou un témoin vide ne lève pas ce refus.
  if (disque && (await uneTraceDeServiceEstPresente(observer))) {
    return ETATS_DE_L_EMPLACEMENT.coffreServiSansManifeste;
  }
  // La restauration écrit le disque en premier. Son absence d'enveloppe peut donc être normale
  // jusqu'à la reprise. La réparation du petit volume seul est aussi disponible depuis l'ADR 0039.
  if (disque || coquille) return ETATS_DE_L_EMPLACEMENT.restaurationInterrompue;
  return (await unFichierNonVide(observer, VOISINS_RESTANTS))
    ? ETATS_DE_L_EMPLACEMENT.enveloppeManquante
    : ETATS_DE_L_EMPLACEMENT.vide;
}

async function uneTraceDeServiceEstPresente(observer) {
  for (const trace of TRACES_DE_SERVICE) {
    if ((await observer(trace)).present) return true;
  }
  return false;
}

async function unFichierNonVide(observer, noms) {
  for (const nom of noms) {
    const { present, size } = await observer(nom);
    if (present && size > 0) return true;
  }
  return false;
}

const MANIFESTE_DU_DISQUE = manifestSidecarName(NOM_DU_VOLUME_APPLICATIF);

/** Les voisins du disque qu'une restauration retire et dont le service laisse une trace. */
const TRACES_DE_SERVICE = Object.freeze([
  generationJournalName(NOM_DU_VOLUME_APPLICATIF),
  temoinSequenceName(NOM_DU_VOLUME_APPLICATIF),
  instantaneSidecarName(NOM_DU_VOLUME_APPLICATIF),
]);

const VOISINS_RESTANTS = Object.freeze([
  ...voisinsDunVolume(NOM_DU_VOLUME_APPLICATIF).filter((nom) => !TRACES_DE_SERVICE.includes(nom)),
  ...voisinsDunVolume(VOLUME_DE_LA_COQUILLE).filter((nom) => nom !== ENVELOPPE_DU_COFFRE),
  migrationJournalName(NOM_DU_VOLUME_APPLICATIF),
  migrationJournalName(VOLUME_DE_LA_COQUILLE),
  manifestSidecarName(VOLUME_DE_LA_COQUILLE),
  FICHIER_DE_SAUVEGARDE,
]);

/**
 * Un manifeste — celui du disque, ou celui qu'une archive emporte — déclare-t-il le volume
 * `application` d'un coffre de la coquille ? Son identifiant ET son format : la coquille n'installe
 * et ne sauvegarde que le format courant, sous l'identité du coffre.
 *
 * @param {{ formatVersion?: unknown, volume?: { id?: unknown } | null } | null} manifeste
 */
export function declareLeVolumeDuCoffre(manifeste) {
  return (
    manifeste?.volume?.id === IDENTIFIANT_DU_COFFRE &&
    manifeste.formatVersion === FORMAT_VOLUME_COURANT
  );
}

/** Le manifeste du volume `application`, analysé, ou `null` s'il est absent ou illisible. */
async function manifesteLisible(lireVoisin) {
  try {
    const octets = await lireVoisin(MANIFESTE_DU_DISQUE);
    return octets === null ? null : parseManifest(octets);
  } catch (cause) {
    if (isManifestError(cause, MANIFEST_ERROR_CODES.malformed)) return null;
    throw cause;
  }
}

/**
 * Le volume `coquille` porte-t-il ENCORE l'identité du coffre dans son en-tête ?
 *
 * C'est la signature d'un coffre créé avant l'ADR 0039 : le petit volume y naissait sous la constante
 * qui est désormais celle du coffre. Un en-tête illisible ne conclut rien — l'ouverture le refusera
 * sous son propre code, et ce module ne devine pas.
 */
async function volumeCoquilleAnterieur(lireEnTete) {
  const octets = await lireEnTete(VOLUME_DE_LA_COQUILLE);
  if (octets === null || octets.byteLength < EN_TETE_OCTETS) return false;
  const lu = decoderEnTeteDeVolume(octets.subarray(0, EN_TETE_OCTETS), {
    formatVersion: FORMAT_VOLUME_COURANT,
  });
  return (
    lu.valide && identifiantVolumeEnTexte(lu.enTete.identifiantVolume) === IDENTIFIANT_DU_COFFRE
  );
}

/**
 * Le fichier porte-t-il la page lisible d'une restauration, sans octets d'une autre page ?
 *
 * La restauration écrit la page de l'archive — domaine `recuperation` — AVANT le manifeste. Toute
 * mutation ultérieure (créer un moyen, révoquer) écrit une page du domaine `enveloppe`. Le moindre
 * octet dans la seconde page laisse un doute, même si la première page est celle de l'archive.
 */
export function porteLaPageDUneRestauration(octets) {
  if (octets === null || octets.byteLength > TAILLE_FICHIER_ENVELOPPE) return false;
  const lue = decoderPage(octets.subarray(0, PAGE_OCTETS));
  return (
    lue.valide &&
    lue.page.domaine === OCTET_DOMAINE_RECUPERATION &&
    lue.page.identifiantVolume === IDENTIFIANT_DU_COFFRE &&
    octets.subarray(PAGE_OCTETS).every((octet) => octet === 0)
  );
}

/**
 * Le refus qu'un DÉVERROUILLAGE ou un INVENTAIRE doit rendre sur cet état, ou `null`.
 *
 * @param {string} etat
 * @returns {string | null}
 */
export function refusDOuverture(etat) {
  if (etat === ETATS_DE_L_EMPLACEMENT.anterieur) return CODES_REFUS_COQUILLE.coffreAnterieur;
  if (etat === ETATS_DE_L_EMPLACEMENT.disqueDUnAutreCoffre) {
    return CODES_REFUS_COQUILLE.disqueDUnAutreCoffre;
  }
  if (etat === ETATS_DE_L_EMPLACEMENT.coffreServiSansManifeste) {
    return CODES_REFUS_COQUILLE.coffreServiSansManifeste;
  }
  if (etat === ETATS_DE_L_EMPLACEMENT.enveloppeManquante) {
    return CODES_REFUS_COQUILLE.enveloppeManquante;
  }
  if (etat === ETATS_DE_L_EMPLACEMENT.restaurationInterrompue) {
    return CODES_REFUS_COQUILLE.restaurationInterrompue;
  }
  return null;
}

/**
 * Ce qu'une RESTAURATION fait de cet état : refuser, restaurer, ou réparer puis restaurer.
 *
 * @param {string} etat
 * @returns {{ code: string | null, reparer: boolean }}
 */
export function decisionDeRestauration(etat) {
  if (etat === ETATS_DE_L_EMPLACEMENT.vide) return { code: null, reparer: false };
  if (etat === ETATS_DE_L_EMPLACEMENT.restaurationInterrompue) return { code: null, reparer: true };
  return {
    code: refusDOuverture(etat) ?? CODES_REFUS_COQUILLE.emplacementOccupe,
    reparer: false,
  };
}

/** Les gestes qui mutent ou exportent le coffre : aucun n'est admis ailleurs que sur le canal privilégié. */
export const GESTES_DE_PORTABILITE = Object.freeze(
  new Set([
    TYPES_PRIVILEGIES.sauvegarder,
    TYPES_PRIVILEGIES.restaurer,
    TYPES_PRIVILEGIES.revoquerEnUrgence,
    TYPES_PRIVILEGIES.retirerAutresCodes,
    TYPES_PRIVILEGIES.ajouterMoyen,
  ]),
);

/**
 * Les gestes LONGS : pendant eux, portabilité et nouveaux gestes longs sont refusés à l'arrivée.
 * Les deux gestes de portabilité qui battent en font partie — une sauvegarde pendant une
 * restauration n'a pas de sens, et une seconde sauvegarde écraserait le fichier de la première.
 */
export const GESTES_LONGS = Object.freeze(
  new Set([
    TYPES_PRIVILEGIES.application,
    TYPES_PRIVILEGIES.reprendreInstallation,
    TYPES_PRIVILEGIES.sauvegarder,
    TYPES_PRIVILEGIES.restaurer,
  ]),
);

/**
 * Le refus d'un geste de portabilité ou d'un nouveau geste long pendant un geste long, ou `null`.
 *
 * Il est jugé À L'ARRIVÉE du message, hors de la file du canal : le Worker sert ses gestes en série,
 * et une révocation mise en file derrière un boot attendrait deux minutes sans le dire.
 *
 * @param {string} type @param {number} gestesLongsEnCours
 */
export function refusPendantUnGesteLong(type, gestesLongsEnCours) {
  if (!GESTES_DE_PORTABILITE.has(type) && !GESTES_LONGS.has(type)) return null;
  return gestesLongsEnCours > 0 ? CODES_REFUS_COQUILLE.gesteEnCours : null;
}

/**
 * Lit l'EN-TÊTE d'une archive sans rien vérifier, pour deux questions : décrit-elle le volume d'un
 * coffre de la coquille, et emporte-t-elle une enveloppe de récupération ?
 *
 * Ce n'est PAS la vérification — `importArchive` la fait, entière, avant toute écriture. Ce sont
 * deux refus anticipés, et le premier n'est pas un confort :
 *
 *  - une archive d'un AUTRE volume passe toutes les gardes de `importArchive` — elles jugent la
 *    cohérence de l'archive avec elle-même — et donnait un disque que la coquille refusait ensuite
 *    d'ouvrir comme de réparer (revue de la PR #208, constat 5). Elle est refusée avant tout octet ;
 *  - une archive qui DÉCLARE `recovery: null` donnerait un coffre que rien n'ouvre, et le dire avant
 *    de copier des centaines de mébioctets vaut mieux que le dire après.
 *
 * Une archive dont l'en-tête ne se lit pas rend `lisible: false`, et `importArchive` la refuse sous
 * son code : son lecteur exige le même marqueur, la même borne et un en-tête v3 qui déclare
 * `recovery`.
 *
 * @param {Uint8Array} tete les premiers octets de l'archive (préambule et en-tête)
 * @returns {{ lisible: boolean, duCoffre: boolean, emporteUneRecuperation: boolean }}
 */
export function enTeteDArchive(tete) {
  const illisible = { lisible: false, duCoffre: false, emporteUneRecuperation: false };
  if (!(tete instanceof Uint8Array) || tete.byteLength < PREAMBLE_BYTES) return illisible;
  if (!hasArchiveMagic(tete)) return illisible;
  const longueur = new DataView(tete.buffer, tete.byteOffset, tete.byteLength).getUint32(
    ARCHIVE_MAGIC.byteLength,
    false,
  );
  if (tete.byteLength < PREAMBLE_BYTES + longueur) return illisible;
  try {
    const entete = JSON.parse(
      new TextDecoder().decode(tete.subarray(PREAMBLE_BYTES, PREAMBLE_BYTES + longueur)),
    );
    if (entete === null || typeof entete !== "object" || !Object.hasOwn(entete, "recovery")) {
      return illisible;
    }
    return {
      lisible: true,
      duCoffre: declareLeVolumeDuCoffre(entete.manifest),
      emporteUneRecuperation: entete.recovery !== null,
    };
  } catch {
    return illisible;
  }
}

/**
 * La CIBLE de restauration du coffre : celle de `createOpfsImportTarget` pour le volume
 * `application`, à UNE différence près — l'enveloppe emportée est posée là où le Worker de
 * confiance la lit, `coquille.cles`, et non à côté du disque.
 *
 * L'ordre de `importArchive` n'est pas touché : disque écrit, flushé et RELU, puis l'enveloppe, puis
 * l'engagement, puis le manifeste en dernier. Une archive sans enveloppe est refusée ici aussi, en
 * défense : `enTeteDArchive` l'a déjà refusée avant toute écriture.
 *
 * @param {object} base la cible de `createOpfsImportTarget(NOM_DU_VOLUME_APPLICATIF)`
 * @param {{ ecrireLEnveloppe: (octets: Uint8Array) => Promise<void> }} primitives
 */
export function cibleDuCoffre(base, { ecrireLEnveloppe, avantDEcrire }) {
  return Object.freeze({
    ...base,
    // `importArchive` a tout vérifié avant d'ouvrir la cible : c'est le dernier instant sans écriture.
    async open(options) {
      await avantDEcrire();
      return base.open(options);
    },
    async commitRecoveryEnvelope(octets) {
      if (octets === null) {
        throw Object.assign(new Error(messageSansRecuperation()), {
          code: CODES_REFUS_COQUILLE.archiveSansRecuperation,
        });
      }
      await ecrireLEnveloppe(octets);
    },
  });
}

function messageSansRecuperation() {
  return "L'archive n'emporte aucune enveloppe de récupération : le coffre restauré ne s'ouvrirait pas.";
}

/**
 * Le BILAN d'une révocation d'urgence : ce qui reste, ce qui a été retiré — des NOMS et des
 * NOMBRES, jamais un identifiant d'emplacement, jamais un octet.
 *
 * @param {{ avant: { emplacements: { typeKek: number }[] },
 *           apres: { version: number, emplacements: { typeKek: number }[] } }} inventaires
 */
export function bilanDeRevocation({ avant, apres }) {
  const nom = (typeKek) => MOYENS_SERVIS[typeKek]?.nom ?? `type-${typeKek}`;
  const compter = (emplacements) => {
    const comptes = {};
    for (const { typeKek } of emplacements)
      comptes[nom(typeKek)] = (comptes[nom(typeKek)] ?? 0) + 1;
    return comptes;
  };
  const restants = compter(apres.emplacements);
  const retires = {};
  for (const [moyen, nombre] of Object.entries(compter(avant.emplacements))) {
    const ecart = nombre - (restants[moyen] ?? 0);
    if (ecart > 0) retires[moyen] = ecart;
  }
  return Object.freeze({
    versionEnveloppe: apres.version,
    restants: Object.freeze(restants),
    retires: Object.freeze(retires),
    nombreRetires: avant.emplacements.length - apres.emplacements.length,
    nombreRestants: apres.emplacements.length,
  });
}
