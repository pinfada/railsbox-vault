// #408 : la naissance, le versement et la datation partagent UN handle exclusif.
// La capacité est attachée au backend né ici, jamais déduite d'un nom ou d'une empreinte.
import { prendreCreationContinue } from "./opfs-volume-ouverture.mjs";
import { ouvrirGeneration } from "./opfs-generation-voisins.mjs";
import { ecarterLeJournalDeCreation } from "./opfs-racine-initiale.mjs";
import { STORAGE_ERROR_CODES, StorageError } from "./storage-errors.mjs";

/**
 * Date sans rouvrir le volume, avec la MÊME session de scellement et ses compteurs vivants.
 * L'appelant garde le backend jusqu'au manifeste et le ferme dans son finally.
 * Une capacité consommée, un backend fermé ou un journal en service ne peut pas être redaté.
 */
export async function daterCreationContinue({ backend }) {
  const options = prendreCreationContinue(backend);
  if (!options) {
    throw new StorageError(
      STORAGE_ERROR_CODES.creationNonConfirmee,
      "La datation exige le handle exclusif de cette naissance.",
    );
  }
  // Vérifie aussi que le handle ORIGINAL est encore vivant, avant tout retrait de racine.
  await backend.flush();
  await ecarterLeJournalDeCreation(options.name, options.openHandle, options.size);
  const magasin = await ouvrirGeneration(options);
  try {
    return magasin.rapport;
  } finally {
    magasin.close();
  }
}
