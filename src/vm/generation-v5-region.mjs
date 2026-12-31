import { SECTOR_SIZE } from "./block-geometry.mjs";
import { present, secteursPresents, refuserV5 } from "./generation-v5-format.mjs";
import { RANG_SECTEUR_DE_VOLUME } from "./scellement.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";
import { STORAGE_ERROR_CODES } from "./storage-errors.mjs";
import {
  SCEAU_OCTETS,
  decoderSceau,
  offsetDeCharge,
  offsetDeSceau,
} from "./volume-chiffre-format.mjs";

export class RegionV5 {
  #volume;
  #support;
  #disposition;
  #scellement;

  constructor({ volume, support, disposition, scellement }) {
    this.#volume = volume;
    this.#support = support;
    this.#disposition = disposition;
    this.#scellement = scellement;
  }

  lire(offset, longueur) {
    const octets = this.#support.lire(offset, longueur);
    if (octets.length !== longueur) {
      throw refuserV5(this.#volume, "Lecture courte du support.", STORAGE_ERROR_CODES.shortRead);
    }
    return octets;
  }

  lireSceau(index) {
    return this.lire(offsetDeSceau(this.#disposition, index * SECTOR_SIZE), SCEAU_OCTETS);
  }

  lireScelle(index) {
    return {
      sceau: this.lireSceau(index),
      chiffre: this.lire(offsetDeCharge(this.#disposition, index * SECTOR_SIZE), SECTOR_SIZE),
    };
  }

  async ouvrirSecteur(index, { sceau, chiffre }) {
    const { nonce, etiquette, generation } = decoderSceau(sceau);
    return this.#scellement.ouvrirBloc(
      {
        adresse: index * SECTOR_SIZE,
        longueur: SECTOR_SIZE,
        rang: RANG_SECTEUR_DE_VOLUME,
        generation,
      },
      { nonce, etiquette, chiffre },
    );
  }

  ecrireSecteur({ index, sceau, chiffre }) {
    this.#support.ecrire(offsetDeCharge(this.#disposition, index * SECTOR_SIZE), chiffre);
    this.#support.ecrire(offsetDeSceau(this.#disposition, index * SECTOR_SIZE), sceau);
  }

  barriere() {
    return this.#support.barriere();
  }

  exigerSceauxAbsents(carte, journalises) {
    // Un sceau encore écrit sous une carte plus ancienne trahit un rejeu partiel. Un point de
    // contrôle interrompu peut en avoir posé un, mais seulement à une adresse que couvre le
    // journal authentifié. La naissance ne parcourt pas cette région.
    const secteursParLot = 2048;
    for (let debut = 0; debut < this.#disposition.secteurs; debut += secteursParLot) {
      const nombre = Math.min(secteursParLot, this.#disposition.secteurs - debut);
      const sceaux = this.lire(
        offsetDeSceau(this.#disposition, debut * SECTOR_SIZE),
        nombre * SCEAU_OCTETS,
      );
      for (let index = 0; index < nombre; index += 1) {
        const secteur = debut + index;
        if (present(carte, secteur) || journalises.has(secteur)) continue;
        const offset = index * SCEAU_OCTETS;
        for (let octet = offset; octet < offset + SCEAU_OCTETS; octet += 1) {
          if (sceaux[octet] !== 0) {
            throw refuserV5(this.#volume, "Un sceau existe pour un blanc hors journal.");
          }
        }
      }
    }
  }

  // Empreinte du point de contrôle, avec substitution des anciens sceaux pour les secteurs
  // que le journal authentifié permet de réécrire en place. Les blancs ne demandent aucune E/S.
  empreinte(carte, precedents = new Map()) {
    const empreinte = createSha256Stream();
    empreinte.update(carte);
    const SECTEURS_PAR_LOT = 2048;
    let debut = -1;
    let fin = -1;
    const vider = () => {
      if (debut === -1) return;
      empreinte.update(
        this.lire(
          offsetDeSceau(this.#disposition, debut * SECTOR_SIZE),
          (fin - debut) * SCEAU_OCTETS,
        ),
      );
      debut = -1;
    };
    for (const index of secteursPresents(carte)) {
      const precedent = precedents.get(index);
      if (precedent !== undefined) {
        vider();
        empreinte.update(precedent);
        continue;
      }
      if (index !== fin || fin - debut === SECTEURS_PAR_LOT) vider();
      if (debut === -1) debut = index;
      fin = index + 1;
    }
    vider();
    return empreinte.digest();
  }

  async lireSecteur(index, carte, entree) {
    if (entree !== undefined) return this.ouvrirSecteur(index, entree);
    if (!present(carte, index)) return new Uint8Array(SECTOR_SIZE);
    return this.ouvrirSecteur(index, this.lireScelle(index));
  }
}
