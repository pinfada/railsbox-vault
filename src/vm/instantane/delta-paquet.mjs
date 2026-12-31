// Écritures invitées éphémères (#238, ADR 0041 §2). Jamais d'écriture sur l'artefact source.
import { BLOC_OCTETS } from "./tampon-rootfs.mjs";
export const BUDGET_DELTA_PAQUET = 32 * 1024 * 1024;
export const CODE_DELTA_PAQUET_TROP_GRAND = "VAULT_INSTANTANE_DELTA_PAQUET_TROP_GRAND";

function verifierBudget(nombre, budget) {
  if (nombre * BLOC_OCTETS > budget) {
    throw Object.assign(new Error("Delta du paquet : budget RAM dépassé"), {
      code: CODE_DELTA_PAQUET_TROP_GRAND,
    });
  }
}

export function creerDeltaPaquet(plan, lireBase, budget) {
  const pages = new Map();
  return {
    octets: () => pages.size * BLOC_OCTETS,
    async ecrire(debut, octets) {
      if (octets.length === 0) return;
      const premier = Math.floor(debut / BLOC_OCTETS);
      const dernier = Math.floor((debut + octets.length - 1) / BLOC_OCTETS);
      let nouvelles = 0;
      for (let index = premier; index <= dernier; index += 1) if (!pages.has(index)) nouvelles += 1;
      verifierBudget(pages.size + nouvelles, budget);
      const preparees = [];
      for (let index = premier; index <= dernier; index += 1) {
        const position = index * BLOC_OCTETS;
        const taille = Math.min(BLOC_OCTETS, plan.octets - position);
        const de = Math.max(debut, position),
          fin = Math.min(debut + octets.length, position + taille);
        const avant = pages.get(index);
        const page = avant
          ? avant.slice()
          : de === position && fin === position + taille
            ? new Uint8Array(taille)
            : await lireBase(position, taille);
        page.set(octets.subarray(de - debut, fin - debut), de - position);
        preparees.push([index, page]);
      }
      for (const [index, page] of preparees) pages.set(index, page);
    },
    appliquer(debut, cible) {
      const fin = debut + cible.length;
      for (let index = Math.floor(debut / BLOC_OCTETS); index * BLOC_OCTETS < fin; index += 1) {
        const page = pages.get(index);
        if (!page) continue;
        const position = index * BLOC_OCTETS;
        const de = Math.max(debut, position),
          jusqua = Math.min(fin, position + page.length);
        cible.set(page.subarray(de - position, jusqua - position), de - debut);
      }
    },
    capturer: () => [...pages].map(([index, page]) => [index, page.slice()]),
    verifierRestauration(blocs) {
      verifierBudget(blocs.length, budget);
    },
    restaurer(blocs) {
      for (const [index, page] of blocs) pages.set(index, page.slice());
    },
  };
}

export function verifierDelta([taille, granularite, blocs], plan) {
  if (taille !== plan.octets || granularite !== BLOC_OCTETS || !Array.isArray(blocs))
    throw new Error("Delta HDA incompatible");
  const vus = new Set();
  for (const [index, octets] of blocs) {
    const position = index * BLOC_OCTETS;
    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      position >= taille ||
      vus.has(index) ||
      !(octets instanceof Uint8Array) ||
      octets.length !== Math.min(BLOC_OCTETS, taille - position)
    ) {
      throw new Error("Delta HDA : page invalide");
    }
    vus.add(index);
  }
}
