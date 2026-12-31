import { SECTOR_SIZE } from "./block-geometry.mjs";
import { selDuDomaine, SEL_DE_DOMAINE_OCTETS } from "./derivation/cle-de-domaine.mjs";
import { cleDeDomaineDuVolume } from "./derivation/hierarchie-de-volume.mjs";
import {
  ETIQUETTE_OCTETS,
  GENERATION_MAX,
  NONCE_OCTETS,
} from "./format-chiffre/identite-logique.mjs";
import { STORAGE_ERROR_CODES, StorageError } from "./storage-errors.mjs";
import {
  decoderEnTeteV4,
  encoderEnTeteV4,
  identifiantVolumeEnOctets,
} from "./volume-chiffre-format.mjs";

export const FORMAT_VOLUME_V5 = 5;
const MARQUEUR = new TextEncoder().encode("VLTVOL05");
const MARQUEUR_V4 = new TextEncoder().encode("VLTVOL04");
export const MARQUE_TEMOIN_V5 = new TextEncoder().encode("VLTWIT05");

export function porteEnTeteV5(octets) {
  return MARQUEUR.every((octet, index) => octets[index] === octet);
}

// La région des sceaux et la charge gardent leurs offsets v4. L'en-tête est un localisateur.
export function encoderEnTeteV5(options) {
  const octets = encoderEnTeteV4(options);
  octets.set(MARQUEUR);
  vue(octets).setUint32(8, FORMAT_VOLUME_V5, true);
  return octets;
}

export function decoderEnTeteV5(octets) {
  if (!porteEnTeteV5(octets) || vue(octets).getUint32(8, true) !== FORMAT_VOLUME_V5) {
    return { valide: false, raison: "En-tête v5 incohérent." };
  }
  const copie = octets.slice();
  copie.set(MARQUEUR_V4);
  vue(copie).setUint32(8, 4, true);
  return decoderEnTeteV4(copie);
}

export const vue = (octets) => new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
export const entier = (octets, offset) => Number(vue(octets).getBigUint64(offset, true));
export const ecrireEntier = (octets, offset, valeur) =>
  vue(octets).setBigUint64(offset, BigInt(valeur), true);

export function refuserV5(volume, raison, code = STORAGE_ERROR_CODES.generationCorrupt) {
  return new StorageError(code, `Volume « ${volume} » v5 refusé. ${raison}`, { volume, raison });
}

export const carteOctets = (taille) => Math.ceil(taille / SECTOR_SIZE / 8);
export const present = (carte, index) => (carte[Math.floor(index / 8)] & (1 << (index & 7))) !== 0;
export function marquerPresent(carte, index) {
  carte[Math.floor(index / 8)] |= 1 << (index & 7);
}

export function* secteursPresents(carte) {
  for (let index = 0; index < carte.length; index += 1) {
    for (let bits = carte[index]; bits !== 0; bits &= bits - 1) {
      yield index * 8 + (31 - Math.clz32(bits & -bits));
    }
  }
}

export function exigerCarte(carte, taille, volume) {
  const bitsUtiles = (taille / SECTOR_SIZE) % 8;
  if (
    carte.length !== carteOctets(taille) ||
    (bitsUtiles !== 0 && carte.at(-1) >> bitsUtiles !== 0)
  ) {
    throw refuserV5(volume, "Carte de présence de largeur ou de remplissage invalide.");
  }
}

const AAD = new TextEncoder().encode("railsbox-vault/volume-v5/aad/v1");
const SURCOUT_AEAD = SEL_DE_DOMAINE_OCTETS + NONCE_OCTETS + ETIQUETTE_OCTETS;
const CHAMPS_RACINE_OCTETS = 120;
const SHA256_OCTETS = 32;

// Chaque artefact possède un domaine et une clé HKDF à usage unique (sel aléatoire de 32 octets).
// Même deux tentatives interrompues à la même séquence tirent des clés indépendantes.
export class ScellementV5 {
  #materiau;
  #volume;
  #taille;

  constructor({ materiau, volume, taille }) {
    this.#materiau = materiau;
    this.#volume = volume;
    this.#taille = taille;
  }

  #algorithme(nonce, sequence) {
    const liaisons = new Uint8Array(AAD.length + 36);
    liaisons.set(AAD);
    liaisons.set(identifiantVolumeEnOctets(this.#volume), AAD.length);
    ecrireEntier(liaisons, AAD.length + 16, this.#taille);
    ecrireEntier(liaisons, AAD.length + 24, sequence);
    vue(liaisons).setUint32(AAD.length + 32, SECTOR_SIZE, true);
    return { name: "AES-GCM", iv: nonce, additionalData: liaisons };
  }

  #cle(domaine, sel) {
    return cleDeDomaineDuVolume({
      materiau: this.#materiau,
      identifiantVolume: this.#volume,
      versionDeFormat: FORMAT_VOLUME_V5,
      domaine,
      sel,
    });
  }

  async sceller(domaine, sequence, clair) {
    const sel = selDuDomaine(domaine);
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE_OCTETS));
    const cle = await this.#cle(domaine, sel);
    const chiffre = await crypto.subtle.encrypt(this.#algorithme(nonce, sequence), cle, clair);
    const scelle = new Uint8Array(clair.length + SURCOUT_AEAD);
    scelle.set(sel);
    scelle.set(nonce, SEL_DE_DOMAINE_OCTETS);
    scelle.set(new Uint8Array(chiffre), SEL_DE_DOMAINE_OCTETS + NONCE_OCTETS);
    return scelle;
  }

  async ouvrir(domaine, sequence, scelle, taille) {
    if (scelle.length !== taille + SURCOUT_AEAD) {
      throw refuserV5(this.#volume, `Objet « ${domaine} » tronqué.`);
    }
    const sel = scelle.subarray(0, SEL_DE_DOMAINE_OCTETS);
    const nonce = scelle.subarray(SEL_DE_DOMAINE_OCTETS, SEL_DE_DOMAINE_OCTETS + NONCE_OCTETS);
    const cle = await this.#cle(domaine, sel);
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt(
          this.#algorithme(nonce, sequence),
          cle,
          scelle.subarray(SEL_DE_DOMAINE_OCTETS + NONCE_OCTETS),
        ),
      );
    } catch (cause) {
      if (cause?.name !== "OperationError") throw cause;
      throw refuserV5(
        this.#volume,
        `Sceau « ${domaine} » refusé.`,
        STORAGE_ERROR_CODES.sceauRefuse,
      );
    }
  }
}

export const racineV5Octets = (taille) => CHAMPS_RACINE_OCTETS + carteOctets(taille) + SURCOUT_AEAD;
export const temoinV5Octets = 16 + SHA256_OCTETS + SURCOUT_AEAD;
export const clairRacineV5Octets = (taille) => CHAMPS_RACINE_OCTETS + carteOctets(taille);
export const clairTemoinV5Octets = SHA256_OCTETS;

export function encoderRacineV5(racine) {
  const clair = new Uint8Array(CHAMPS_RACINE_OCTETS + racine.carte.length);
  ecrireEntier(clair, 0, racine.generation);
  ecrireEntier(clair, 8, racine.charge);
  ecrireEntier(clair, 16, racine.compteur);
  clair.set(racine.precedente, 24);
  clair.set(racine.empreinteJournal, 56);
  clair.set(racine.empreinteRegion, 88);
  clair.set(racine.carte, CHAMPS_RACINE_OCTETS);
  return clair;
}

export function decoderRacineV5(clair, taille, volume) {
  const generation = entier(clair, 0);
  const charge = entier(clair, 8);
  const compteur = entier(clair, 16);
  if (
    generation > GENERATION_MAX ||
    !Number.isSafeInteger(charge) ||
    !Number.isSafeInteger(compteur)
  ) {
    throw refuserV5(volume, "Compteurs de la racine hors bornes.");
  }
  const carte = clair.subarray(CHAMPS_RACINE_OCTETS);
  exigerCarte(carte, taille, volume);
  return {
    generation,
    charge,
    compteur,
    precedente: clair.subarray(24, 56),
    empreinteJournal: clair.subarray(56, 88),
    empreinteRegion: clair.subarray(88, 120),
    carte,
  };
}
