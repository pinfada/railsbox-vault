import { SECTOR_SIZE } from "./block-geometry.mjs";
import { egalesEnTempsConstant } from "./format-chiffre/octets.mjs";
import { FORMAT_VOLUME_V5, refuserV5 } from "./generation-v5-format.mjs";
import { openOpfsVolume } from "./opfs-volume-ouverture.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";
import { FORMAT_VOLUME_V4 } from "./volume-chiffre-format.mjs";

const LOT_OCTETS = 1024 * 1024;
const estBlanc = (octet) => octet === 0;

async function empreinteClaire(volume) {
  const flux = createSha256Stream();
  for (let offset = 0; offset < volume.size(); offset += LOT_OCTETS) {
    flux.update(await volume.read(offset, Math.min(LOT_OCTETS, volume.size() - offset)));
  }
  return flux.digest();
}

async function copierEtVerifier(source, destination, empreinteSource) {
  const taille = source.size();
  for (let offset = 0; offset < taille; offset += LOT_OCTETS) {
    // Le chemin v4 déchiffre chaque secteur, y compris les blancs qu'on omet ensuite.
    const bloc = await source.read(offset, Math.min(LOT_OCTETS, taille - offset));
    for (let relatif = 0; relatif < bloc.length; relatif += SECTOR_SIZE) {
      const clair = bloc.subarray(relatif, relatif + SECTOR_SIZE);
      if (!clair.every(estBlanc)) await destination.write(offset + relatif, clair);
    }
    await destination.flush();
  }
  await destination.generation.pointDeControle();
  if (!egalesEnTempsConstant(empreinteSource, await empreinteClaire(destination))) {
    throw refuserV5(destination.name, "La destination diffère du volume v4 vérifié.");
  }
}

/**
 * Prépare une nouvelle image nommée. La source et la destination restent sous exclusivité au
 * moment de la publication. Le fichier et les voisins de la source restent disponibles en v4.
 */
export async function migrerVolumeV4VersV5({ name, cible, cle, openHandle }) {
  const source = await openOpfsVolume({ name, cle, openHandle, formatVersion: FORMAT_VOLUME_V4 });
  try {
    const empreinteSource = await empreinteClaire(source);
    const destination = await openOpfsVolume({
      name: cible,
      size: source.size(),
      cle,
      openHandle,
      formatVersion: FORMAT_VOLUME_V5,
      nouveauSeulement: true,
      initialiser: (backend) => copierEtVerifier(source, backend, empreinteSource),
    });
    try {
      return { name: cible, volume: destination.identifiantVolume, taille: destination.size() };
    } finally {
      await destination.close();
    }
  } finally {
    await source.close();
  }
}
