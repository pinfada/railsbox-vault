import { toStorageError } from "./opfs-error-mapping.mjs";
import {
  ENVELOPPE_SIDECAR_SUFFIX,
  migrationJournalName,
  voisinsDunVolume,
} from "./opfs-sync-access.mjs";
import { STORAGE_ERROR_CODES, StorageError } from "./storage-errors.mjs";

/** Ferme un handle après une ouverture ratée, sans jamais masquer l'erreur d'origine. */
export function abandonHandle(handle, name, original) {
  try {
    handle.close();
  } catch (cause) {
    return new StorageError(
      STORAGE_ERROR_CODES.supportFailure,
      `${original.message} La fermeture de secours du volume « ${name} » a elle aussi échoué : ${cause?.name ?? cause}.`,
      { volume: name, initial: original.code, cause: cause?.name ?? "Error" },
    );
  }
  return original;
}

/**
 * Les voisins ORPHELINS qu'une NAISSANCE retire (#145), dérivés de `voisinsDunVolume` — jamais
 * recopiés — pour rester la MÊME liste que `removeOpfsVolume`, à deux différences près :
 *
 *  - l'ENVELOPPE DE CLÉ (`.cles`) est EXCLUE. La création d'un volume chiffré l'écrit AVANT le
 *    volume (`preparerEnveloppeDeVolume`, ADR 0020 : « une coupure laisse au pire une enveloppe
 *    orpheline, jamais un volume qu'aucune clé n'ouvre »), et une naissance qui la retirerait
 *    détruirait l'enveloppe qu'on vient de poser pour CE volume ;
 *  - le JOURNAL DE MIGRATION est AJOUTÉ. Il n'est pas dans `voisinsDunVolume` — c'est le geste qui
 *    inscrit le manifeste restauré ou créé (`writeVolumeManifest`) qui le retire d'ordinaire —, mais
 *    un volume qui NAÎT n'a hérité d'aucune migration en cours.
 */
function voisinsOrphelinsALaNaissance(name) {
  return [
    ...voisinsDunVolume(name).filter((voisin) => !voisin.endsWith(ENVELOPPE_SIDECAR_SUFFIX)),
    migrationJournalName(name),
  ];
}

/**
 * RETIRE, à la naissance, chaque voisin orphelin qui porte encore des octets — un témoin, un journal
 * de génération, un instantané ou un journal de migration laissés par un volume du MÊME NOM,
 * supprimé sans passer par `removeOpfsVolume` (#145). Sans ce retrait, un témoin périmé fait refuser
 * le volume neuf par `VAULT_STORAGE_SCEAU_REFUSE` dès la récupération de sa génération, puisqu'il
 * atteste une identité que ce volume-ci n'a jamais portée.
 *
 * Un voisin déjà VIDE n'est pas ÉCRIT : c'est ce qu'un voisin qui n'a jamais existé laisse dans ce
 * même support (`lireTemoinDuSupport`), et une naissance sans aucun orphelin — le cas le plus
 * fréquent, de loin — ne doit tronquer et barrer aucun fichier pour rien.
 *
 * Rend la liste des voisins RÉELLEMENT retirés — jamais celle des voisins visés — pour que le compte
 * rendu de l'ouverture ne publie qu'un retrait qui a eu lieu.
 */
export async function retirerVoisinsOrphelins(name, openHandle) {
  const retires = [];
  for (const voisin of voisinsOrphelinsALaNaissance(name)) {
    let handle;
    try {
      handle = await openHandle(voisin);
    } catch (cause) {
      throw toStorageError(cause, { operation: "open-orphelin", volume: voisin });
    }
    try {
      if (handle.getSize() > 0) {
        handle.truncate(0);
        handle.flush();
        retires.push(voisin);
      }
    } catch (cause) {
      throw abandonHandle(
        handle,
        voisin,
        toStorageError(cause, { operation: "retirer-orphelin", volume: voisin }),
      );
    }
    handle.close();
  }
  return Object.freeze(retires);
}
