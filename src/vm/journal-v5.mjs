import { SECTOR_SIZE } from "./block-geometry.mjs";
import { ecrireEntier, entier, refuserV5 } from "./generation-v5-format.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";
import { SCEAU_OCTETS, decoderSceau } from "./volume-chiffre-format.mjs";

const TRANSITION_PRESENT = 1;
const SCEAU_PRECEDENT = 9;
const SCEAU_NEUF = SCEAU_PRECEDENT + SCEAU_OCTETS;
const CHARGE = SCEAU_NEUF + SCEAU_OCTETS;
export const ENTREE_V5_OCTETS = CHARGE + SECTOR_SIZE;

export function encoderEntreeV5(index, precedent, sceau, chiffre) {
  const octets = new Uint8Array(ENTREE_V5_OCTETS);
  ecrireEntier(octets, 0, index);
  octets[8] = TRANSITION_PRESENT;
  octets.set(precedent, SCEAU_PRECEDENT);
  octets.set(sceau, SCEAU_NEUF);
  octets.set(chiffre, CHARGE);
  return octets;
}

export function lireEntreeV5(octets, nombreSecteurs, volume) {
  const index = entier(octets, 0);
  if (index >= nombreSecteurs || octets[8] !== TRANSITION_PRESENT) {
    throw refuserV5(volume, "Adresse ou transition invalide dans le journal.");
  }
  const sceau = octets.subarray(SCEAU_NEUF, CHARGE);
  return {
    index,
    precedent: octets.subarray(SCEAU_PRECEDENT, SCEAU_NEUF),
    sceau,
    chiffre: octets.subarray(CHARGE),
    generation: decoderSceau(sceau).generation,
  };
}

export function empreinteEntreeV5(octets) {
  return createSha256Stream().update(octets).digest();
}

export function empreinteChargeV5(empreintes, longueur) {
  const flux = createSha256Stream();
  const nombre = longueur / ENTREE_V5_OCTETS;
  for (let index = 0; index < nombre; index += 1) {
    flux.update(empreintes[index]);
  }
  return flux.digest();
}
