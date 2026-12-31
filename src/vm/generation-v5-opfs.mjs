import { importerMateriauMaitre } from "./derivation/cle-de-domaine.mjs";
import { egalesEnTempsConstant } from "./format-chiffre/octets.mjs";
import { GenerationV5 } from "./generation-v5.mjs";
import {
  FORMAT_VOLUME_V5,
  MARQUE_TEMOIN_V5,
  ScellementV5,
  refuserV5,
} from "./generation-v5-format.mjs";
import { JournalDeGeneration } from "./generation-journal.mjs";
import { OpfsBlockBackend } from "./opfs-block-backend.mjs";
import { rendreSansMasquer, saisirVoisin } from "./opfs-generation-voisins.mjs";
import { generationJournalName, temoinSequenceName } from "./opfs-sync-access.mjs";
import { toStorageError } from "./opfs-error-mapping.mjs";
import { Scellement } from "./scellement.mjs";

export async function refuserNaissanceV4SousTemoinV5(name, openHandle) {
  const handle = await saisirVoisin(openHandle, temoinSequenceName(name), {
    operation: "open-temoin",
    volume: name,
  });
  try {
    if (
      handle.getSize() >= MARQUE_TEMOIN_V5.length &&
      egalesEnTempsConstant(
        new JournalDeGeneration(name, handle).lire(0, MARQUE_TEMOIN_V5.length),
        MARQUE_TEMOIN_V5,
      )
    ) {
      throw refuserV5(name, "Le témoin v5 survit à la disparition du fichier de données.");
    }
  } finally {
    handle.close();
  }
}

async function ouvrirGenerationV5({ name, saisi, cle, openHandle, seuil, preparer }) {
  const { handle, disposition, identifiantVolume, naissance } = saisi;
  let journal;
  let temoin;
  try {
    journal = await saisirVoisin(openHandle, generationJournalName(name), {
      operation: "open-generation",
      volume: name,
    });
    temoin = await saisirVoisin(openHandle, temoinSequenceName(name), {
      operation: "open-temoin",
      volume: name,
    });
    // Un support tronqué à zéro ne peut jamais passer pour une naissance sous un témoin présent.
    if (naissance && (journal.getSize() !== 0 || temoin.getSize() !== 0)) {
      throw refuserV5(name, "Données absentes sous un journal ou un témoin présent.");
    }
    const materiau = await importerMateriauMaitre(cle);
    const scellement = await Scellement.ouvrir({
      volume: identifiantVolume,
      cleOctets: materiau,
      formatVersion: FORMAT_VOLUME_V5,
    });
    const chiffre = new ScellementV5({
      materiau,
      volume: identifiantVolume,
      taille: disposition.tailleLogique,
    });
    const magasin = new GenerationV5({
      volume: name,
      disposition,
      scellement,
      chiffre,
      handle,
      journal,
      temoin,
      seuil,
    });
    if (naissance) preparer();
    await magasin.ouvrir(naissance);
    return magasin;
  } catch (cause) {
    if (temoin !== undefined) rendreSansMasquer(temoin);
    if (journal !== undefined) rendreSansMasquer(journal);
    rendreSansMasquer(handle);
    throw toStorageError(cause, { operation: "recover-generation-v5", volume: name });
  }
}

function exigerSessionV5(
  { name, transactionnel, creation, clotureParDatation, datationContinue },
  handle,
) {
  if (!transactionnel || creation !== null || clotureParDatation || datationContinue) {
    rendreSansMasquer(handle);
    throw refuserV5(name, "Le format v5 exige le journal transactionnel.");
  }
}

export async function ouvrirVolumeV5(saisi, options, { preparer, marquer }) {
  const { name, cle, openHandle, seuilPointDeControle, journal, faults, flushDelay, initialiser } =
    options;
  const { handle, disposition, naissance } = saisi;
  exigerSessionV5(options, handle);
  const magasin = await ouvrirGenerationV5({
    name,
    saisi,
    cle,
    openHandle,
    seuil: seuilPointDeControle,
    preparer,
  });
  const backend = new OpfsBlockBackend({
    name,
    handle,
    size: disposition.tailleLogique,
    disposition,
    journal,
    faults,
    flushDelay,
    naissance,
    chiffre: magasin,
    generation: magasin,
  });
  try {
    if (initialiser !== null) {
      await initialiser(backend);
      await backend.flush();
      await magasin.pointDeControle();
    }
    if (naissance) await marquer(backend);
    return backend;
  } catch (cause) {
    await backend.close().catch(() => {});
    throw cause;
  }
}
