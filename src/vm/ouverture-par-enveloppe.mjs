// Support OPFS des enveloppes et préparation d’une enveloppe de volume (ADR 0020).

import { creerEnveloppe } from "./enveloppe-de-cle.mjs";
import { TAILLE_FICHIER_ENVELOPPE } from "./enveloppe/fichier-enveloppe.mjs";
import { tirerCleDeVolume } from "./enveloppe/identite-enveloppe.mjs";
import { openOpfsSyncAccess, statOpfsVolume } from "./opfs-sync-access.mjs";
import { enveloppeSidecarName } from "./opfs-sync-access.mjs";

/**
 * SUPPORT d'enveloppe adossé à OPFS.
 *
 * Chaque geste ouvre et referme le handle exclusif. C'est délibéré : l'enveloppe est un fichier de
 * seize kilo-octets touché quelques fois dans la vie d'un volume, et garder un handle ouvert
 * dessus le rendrait indisponible à un autre onglet pour rien. Le handle du VOLUME, lui, reste
 * tenu — ce sont deux fichiers, deux durées de vie.
 *
 * @param {string} volume nom du volume ; le voisin est `<volume>.cles`
 * @param {{ openHandle?: Function, stat?: Function }} [primitives]
 */
export function supportEnveloppeOpfs(
  volume,
  { openHandle = openOpfsSyncAccess, stat = statOpfsVolume } = {},
) {
  const nom = enveloppeSidecarName(volume);
  const avecHandle = async (geste) => {
    const handle = await openHandle(nom);
    try {
      return geste(handle);
    } finally {
      handle.close();
    }
  };
  return Object.freeze({
    nom,
    etat: async () => {
      const observe = await stat(nom);
      return { present: observe.present, taille: observe.size };
    },
    lire: (offset, longueur) =>
      avecHandle((handle) => {
        const octets = new Uint8Array(longueur);
        const lus = handle.read(octets, { at: offset });
        if (lus !== longueur) {
          throw new RangeError(
            `Enveloppe « ${nom} » : ${lus} octet(s) lus sur ${longueur} demandés à l'offset ${offset}.`,
          );
        }
        return octets;
      }),
    allouer: (taille) =>
      avecHandle((handle) => {
        handle.truncate(taille);
        handle.flush();
      }),
    ecrire: (offset, octets) =>
      avecHandle((handle) => {
        const ecrits = handle.write(octets, { at: offset });
        if (ecrits !== octets.byteLength) {
          throw new RangeError(
            `Enveloppe « ${nom} » : ${ecrits} octet(s) écrits sur ${octets.byteLength} à l'offset ${offset}.`,
          );
        }
      }),
    barriere: () => avecHandle((handle) => handle.flush()),
  });
}

/**
 * PRÉPARE un volume neuf : tire sa clé de volume, l'enveloppe sous `kek`, et rend l'identifiant et
 * la clé pour que l'appelant crée le volume.
 *
 * L'ordre est une décision, pas une commodité : l'enveloppe est écrite et sa barrière franchie AVANT
 * que le volume n'existe. Une coupure laisse alors au pire une enveloppe orpheline — un fichier de
 * seize kilo-octets qui ne protège rien —, jamais un volume qu'aucune clé n'ouvre. L'ordre inverse
 * aurait produit exactement le sinistre que #21 doit empêcher.
 *
 * La clé rendue est celle que l'appelant doit passer à l'ouvreur, puis EFFACER : ce module ne peut
 * pas l'effacer pour lui, puisqu'il ne tient pas l'ouverture.
 *
 * @param {{ name: string, identifiantVolume: string, kek: Uint8Array, typeKek?: number,
 *           parametres?: Uint8Array, support?: object }} appel
 * @returns {Promise<{ identifiantVolume: string, dek: Uint8Array, identifiantEmplacement: string }>}
 */
export async function preparerEnveloppeDeVolume({
  name,
  identifiantVolume,
  kek,
  typeKek,
  parametres,
  identifiantEmplacement,
  support,
}) {
  const dek = tirerCleDeVolume();
  const creee = await creerEnveloppe({
    support: support ?? supportEnveloppeOpfs(name),
    identifiantVolume,
    dek,
    kek,
    ...(typeKek === undefined ? {} : { typeKek }),
    ...(parametres === undefined ? {} : { parametres }),
    ...(identifiantEmplacement === undefined ? {} : { identifiantEmplacement }),
  });
  return Object.freeze({
    identifiantVolume,
    dek,
    identifiantEmplacement: creee.identifiantEmplacement,
  });
}

export { TAILLE_FICHIER_ENVELOPPE };
