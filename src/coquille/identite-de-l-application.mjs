// L'IDENTITÉ de l'application d'un coffre, telle que le stockage du navigateur la demande (#603, ADR 0068).
//
// Deux applications qui se succèdent sur l'adresse applicative ne doivent pas se lire. Ce qui les distingue :
//
//  - un coffre ÉPINGLÉ : le numéro du dépôt et le fichier de fabrication, que la signature porte
//    (ADR 0059). `app.id` n'y suffit pas : chaque auteur choisit le sien ;
//  - un coffre sans épinglage : `app.id`, celui du volume installé, ou celui que l'adresse sert.
//
// Ni la version, ni l'étiquette : une mise à jour est la même application, et ne perd rien.

import { lireLEtatDEpinglage } from "./distribution-du-demarrage.mjs";
import { lireLeManifesteDuCoffre } from "./mise-a-jour-applicative.mjs";

/**
 * @param {{ etat: object | null, manifeste: object | null, servie: { id?: string } | null }} faits
 * @returns {{ identite: string | null, installee: boolean }}
 */
export function identiteDeLApplication({ etat, manifeste, servie }) {
  const installee = manifeste !== null;
  // Un épinglage qui ne s'ouvre pas ne désigne personne : ni l'éditeur, ni un `app.id` de repli.
  if (etat?.refus !== undefined) return { identite: null, installee };
  if (etat !== null) {
    const { idDepot, workflow } = etat.epinglage;
    return { identite: `editeur:${idDepot}:${workflow}`, installee };
  }
  const id = manifeste?.app?.id ?? servie?.id ?? null;
  return { identite: id === null ? null : `app:${id}`, installee };
}

/** Lit l'épinglage scellé et le manifeste du volume, puis en tire l'identité. Rien n'est écrit. */
export async function lireLIdentiteDeLApplication({
  nom,
  cleDeVolume,
  servie,
  magasin,
  lireManifeste = lireLeManifesteDuCoffre,
}) {
  const etat =
    cleDeVolume === undefined
      ? null
      : await lireLEtatDEpinglage({
          cleDeVolume,
          ...(magasin === undefined ? {} : { magasin }),
        });
  return identiteDeLApplication({ etat, manifeste: await lireManifeste(nom), servie });
}
