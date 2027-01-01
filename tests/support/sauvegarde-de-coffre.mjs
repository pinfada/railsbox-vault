// Une VRAIE sauvegarde de coffre, fabriquée hors du navigateur par les modules de `src/vm/`.

import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { COHERENCE_DE_LA_SAUVEGARDE } from "../../src/coquille/portabilite-du-coffre.mjs";
import { construireEnveloppeDeRecuperation } from "../../src/vm/enveloppe-de-recuperation.mjs";
import { createOpfsArchiveSink } from "../../src/vm/opfs-archive-sink.mjs";
import { ouvrirVolumeBrut } from "../../src/vm/opfs-volume-brut.mjs";
import { backendSource, writeArchive } from "../../src/vm/volume-export.mjs";
import { parseManifest } from "../../src/vm/volume-manifest.mjs";
import { DEK, KEK, magasin } from "../unit/support-archive-recuperation.mjs";
import {
  descripteurDEpreuve,
  installerLeDisque,
  poserLEnveloppe,
} from "../unit/support-coffre-de-la-coquille.mjs";

/** L'application que cette sauvegarde emporte : l'adresse doit servir la même pour la restaurer. */
export const APPLICATION_SAUVEGARDEE = descripteurDEpreuve().application.id;

/** @returns {Promise<Uint8Array>} les octets de l'archive */
export async function octetsDUneSauvegarde() {
  const banc = magasin();
  await installerLeDisque(banc);
  const { support } = await poserLEnveloppe(banc);
  const brut = await ouvrirVolumeBrut({ name: "application", openHandle: banc.store.openHandle });
  const handle = await banc.store.openHandle("sortie");
  await writeArchive({
    source: backendSource(brut),
    sink: createOpfsArchiveSink(handle, { volume: "sortie" }),
    manifest: parseManifest(banc.lire("application.manifest")),
    consistency: COHERENCE_DE_LA_SAUVEGARDE,
    cle: DEK.slice(),
    recovery: await construireEnveloppeDeRecuperation({
      support,
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      kek: KEK,
    }),
  });
  handle.flush();
  handle.close();
  await brut.close();
  return banc.store.snapshot("sortie");
}
