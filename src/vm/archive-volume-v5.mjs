import { SECTOR_SIZE, isBlockGeometry } from "./block-geometry.mjs";
import { DOMAINES, importerMateriauMaitre } from "./derivation/cle-de-domaine.mjs";
import { egalesEnTempsConstant } from "./format-chiffre/octets.mjs";
import {
  FORMAT_VOLUME_V5,
  ScellementV5,
  carteOctets,
  ecrireEntier,
  entier,
  exigerCarte,
  refuserV5,
  secteursPresents,
} from "./generation-v5-format.mjs";
import { RegionV5 } from "./generation-v5-region.mjs";
import { openOpfsVolume } from "./opfs-volume-ouverture.mjs";
import { Scellement } from "./scellement.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";
import { STORAGE_ERROR_CODES } from "./storage-errors.mjs";
import {
  GENERATION_MAX,
  SCEAU_OCTETS,
  decoderSceau,
  identifiantVolumeEnOctets,
  identifiantVolumeEnTexte,
} from "./volume-chiffre-format.mjs";

const MARQUE = new TextEncoder().encode("VLTARC05");
const ENTETE_OCTETS = 40;
const EMPREINTE_OCTETS = 32;
const SURCOUT_AEAD = 60;
const SECTEUR_SCELLE_OCTETS = SCEAU_OCTETS + SECTOR_SIZE;
const SECTEURS_PAR_BARRIERE = 2048;

function refuserArchive(raison) {
  return refuserV5("archive", raison, STORAGE_ERROR_CODES.engagementInvalide);
}

/**
 * Export sous le handle exclusif de la source. `write` reçoit le préfixe puis les secteurs
 * scellés dans l'ordre des bits de la carte. La géométrie OPFS des trous ne traverse jamais l'API.
 */
export async function exporterVolumeV5({ name, cle, write, openHandle }) {
  const backend = await openOpfsVolume({ name, cle, openHandle, formatVersion: FORMAT_VOLUME_V5 });
  try {
    const volume = backend.identifiantVolume;
    const taille = backend.size();
    const materiau = await importerMateriauMaitre(cle);
    const chiffre = new ScellementV5({ materiau, volume, taille });
    let secteurs = 0;
    await backend.generation.parcourirSecteurs({
      commencer: async ({ carte, empreinteRegion, generation }) => {
        const entete = new Uint8Array(ENTETE_OCTETS);
        entete.set(MARQUE);
        ecrireEntier(entete, 8, taille);
        entete.set(identifiantVolumeEnOctets(volume), 16);
        ecrireEntier(entete, 32, generation);
        const clair = new Uint8Array(carte.length + EMPREINTE_OCTETS);
        clair.set(empreinteRegion);
        clair.set(carte, EMPREINTE_OCTETS);
        const scelle = await chiffre.sceller(DOMAINES.archive, generation, clair);
        await write(entete);
        await write(scelle);
      },
      secteur: async ({ sceau, chiffre: octets }) => {
        const entree = new Uint8Array(SECTEUR_SCELLE_OCTETS);
        entree.set(sceau);
        entree.set(octets, SCEAU_OCTETS);
        await write(entree);
        secteurs += 1;
      },
    });
    return { volume, taille, secteurs };
  } finally {
    await backend.close();
  }
}

async function exact(read, offset, longueur) {
  const octets = await read(offset, longueur);
  if (!(octets instanceof Uint8Array) || octets.length !== longueur) {
    throw refuserArchive("Lecture incomplète.");
  }
  return octets;
}

async function decrireArchive({ read, byteLength, cle }) {
  const entete = await exact(read, 0, ENTETE_OCTETS);
  const taille = entier(entete, 8);
  const generation = entier(entete, 32);
  if (
    !egalesEnTempsConstant(entete.subarray(0, 8), MARQUE) ||
    !Number.isSafeInteger(taille) ||
    !isBlockGeometry(taille) ||
    generation > GENERATION_MAX ||
    !Number.isSafeInteger(byteLength)
  ) {
    throw refuserArchive("En-tête invalide.");
  }
  const volume = identifiantVolumeEnTexte(entete.subarray(16, 32));
  const longueur = EMPREINTE_OCTETS + carteOctets(taille);
  const debut = ENTETE_OCTETS + longueur + SURCOUT_AEAD;
  if (debut > byteLength) throw refuserArchive("Carte tronquée.");
  const materiau = await importerMateriauMaitre(cle);
  const chiffre = new ScellementV5({ materiau, volume, taille });
  const scelle = await exact(read, ENTETE_OCTETS, longueur + SURCOUT_AEAD);
  const clair = await chiffre.ouvrir(DOMAINES.archive, generation, scelle, longueur);
  const carte = clair.subarray(EMPREINTE_OCTETS);
  exigerCarte(carte, taille, volume);
  let secteurs = 0;
  for (const index of secteursPresents(carte)) {
    if (index >= taille / SECTOR_SIZE) throw refuserArchive("Secteur hors géométrie.");
    secteurs += 1;
  }
  if (byteLength !== debut + secteurs * SECTEUR_SCELLE_OCTETS) {
    throw refuserArchive("Longueur incompatible avec la carte.");
  }
  return {
    carte,
    taille,
    generation,
    debut,
    volume,
    materiau,
    empreinteRegion: clair.subarray(0, EMPREINTE_OCTETS),
  };
}

async function verserArchive({ backend, archive, read }) {
  const { carte, debut, generation, volume, materiau, empreinteRegion } = archive;
  const scellement = await Scellement.ouvrir({
    volume,
    cleOctets: materiau,
    formatVersion: FORMAT_VOLUME_V5,
    peutSceller: false,
  });
  const region = new RegionV5({ volume, scellement });
  const empreinte = createSha256Stream().update(carte);
  let offset = debut;
  let verse = 0;
  for (const index of secteursPresents(carte)) {
    const entree = await exact(read, offset, SECTEUR_SCELLE_OCTETS);
    const sceau = entree.subarray(0, SCEAU_OCTETS);
    if (decoderSceau(sceau).generation > generation)
      throw refuserArchive("Secteur postérieur à l'archive.");
    empreinte.update(sceau);
    const clair = await region.ouvrirSecteur(index, {
      sceau,
      chiffre: entree.subarray(SCEAU_OCTETS),
    });
    await backend.write(index * SECTOR_SIZE, clair);
    verse += 1;
    if (verse % SECTEURS_PAR_BARRIERE === 0) await backend.flush();
    offset += SECTEUR_SCELLE_OCTETS;
  }
  if (!egalesEnTempsConstant(empreinte.digest(), empreinteRegion)) {
    throw refuserArchive("Les sceaux ne correspondent pas à la carte engagée.");
  }
}

/** Restaure vers une destination neuve et indépendante, avec un nouvel identifiant de volume. */
export async function restaurerVolumeV5({ read, byteLength, name, cle, openHandle }) {
  const archive = await decrireArchive({ read, byteLength, cle });
  const backend = await openOpfsVolume({
    name,
    cle,
    openHandle,
    size: archive.taille,
    formatVersion: FORMAT_VOLUME_V5,
    nouveauSeulement: true,
    initialiser: (backend) => verserArchive({ backend, archive, read }),
  });
  try {
    return { volume: backend.identifiantVolume, taille: backend.size() };
  } finally {
    await backend.close();
  }
}
