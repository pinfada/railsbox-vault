// La REPRISE par instantané distribué, côté coquille (#349, ADR 0058, décisions 1, 2 et 4).
//
// Elle ne vaut que pour le PREMIER démarrage d'un coffre, juste après l'installation : le volume
// porte alors la graine et rien d'autre, exactement ce que la fabrication a booté. L'ordre :
//
//  1. CONTRÔLER la forme et la LIAISON (`liaison.mjs`) ;
//  2. TÉLÉCHARGER l'état v86 et le delta, et confronter leurs tailles et leurs empreintes ;
//  3. DÉCODER le delta et le confronter à la taille du volume ;
//  4. seulement alors, ÉCRIRE le delta dans le volume, le flusher, et ARMER l'adaptateur.
//
// Tout écart en 1, 2 ou 3 rend un MOTIF : aucun octet du volume n'a été écrit, et le boot à froid
// part du même montage. Un échec en 4, ou plus tard (restauration, crochets), lève une erreur
// marquée `repliAFroid` : la session est fermée, et `demarrerAvecRepli` reboote à froid. Le volume
// porte alors la graine, le delta et peut-être quelques écritures du guest restauré — un état
// cohérent pour ext4, rejoué au montage comme après une coupure. Le coffre n'est jamais SERVI à
// moitié réensemencé : la barrière ne tombe qu'au dernier crochet réussi.

import { ouvrirLeFluxDArtefact } from "../flux-d-artefact.mjs";
import { createSha256Stream } from "../sha256-stream.mjs";
import { appliquerLeDelta, decoderLeDelta } from "./delta.mjs";
import { confronterLaLiaison, formeDeLInstantane, liaisonPresente } from "./liaison.mjs";

/**
 * TÉLÉCHARGE un morceau dans un tampon de sa taille annoncée, en le hachant au passage.
 *
 * @param {{ nom: string, octets: number, sha256: string, compression: string,
 *           transfertOctets: number }} morceau
 * @param {{ prefixe: string, recuperer: typeof fetch }} options
 */
export async function acquerirUnMorceau(morceau, { prefixe, recuperer }) {
  const { lecteur, clore } = await ouvrirLeFluxDArtefact(
    { ...morceau, url: `${prefixe}${morceau.nom}` },
    { nom: morceau.nom, recuperer },
  );
  const tampon = new Uint8Array(morceau.octets);
  const empreinte = createSha256Stream();
  let recu = 0;
  for (;;) {
    const { value, done } = await lecteur.read();
    if (done) break;
    if (recu + value.byteLength > morceau.octets) {
      throw new Error(`${morceau.nom} : plus de ${morceau.octets} octets reçus`);
    }
    tampon.set(value, recu);
    empreinte.update(value);
    recu += value.byteLength;
  }
  if (recu !== morceau.octets) {
    throw new Error(`${morceau.nom} : ${recu} octets reçus, ${morceau.octets} annoncés`);
  }
  const transfere = clore(recu);
  const obtenue = empreinte.digestHex();
  if (obtenue !== morceau.sha256) {
    throw new Error(
      `${morceau.nom} : empreinte ${obtenue}, le descripteur déclare ${morceau.sha256}`,
    );
  }
  return { octets: tampon, transfere };
}

/** Les étapes 1 à 3 : rien n'est écrit. Rend `{ motif }` ou `{ etat, delta, transfere }`. */
async function verifierAvantDEcrire({ instantane, presente, prefixe, recuperer, disqueOctets }) {
  const motif = formeDeLInstantane(instantane) ?? confronterLaLiaison(instantane.liaison, presente);
  if (motif !== null) return { motif };
  let etat;
  let delta;
  try {
    etat = await acquerirUnMorceau(instantane.etat, { prefixe, recuperer });
    delta = await acquerirUnMorceau(instantane.delta, { prefixe, recuperer });
  } catch (erreur) {
    return { motif: `acquisition : ${erreur.message}` };
  }
  try {
    const decode = decoderLeDelta(delta.octets, { disqueOctets });
    return { etat: etat.octets, delta: decode, transfere: etat.transfere + delta.transfere };
  } catch (erreur) {
    return { motif: erreur.message };
  }
}

/**
 * PRÉPARE la reprise distribuée sur un volume OUVERT EN ÉCRITURE, avant le boot.
 *
 * @param {{ instantane: object, presente: object, prefixe: string, recuperer?: typeof fetch,
 *           backend: { write: Function, flush: Function }, adapter: { armerLaRepriseDistribuee: Function },
 *           disqueOctets: number }} entrees
 * @returns {Promise<{ utilise: boolean, motif: string | null, etat?: Uint8Array, [k: string]: any }>}
 */
export async function preparerLaRepriseDistribuee({
  instantane,
  presente,
  prefixe,
  recuperer = globalThis.fetch,
  backend,
  adapter,
  disqueOctets,
}) {
  const debut = performance.now();
  const verifie = await verifierAvantDEcrire({
    instantane,
    presente,
    prefixe,
    recuperer,
    disqueOctets,
  });
  if (verifie.motif !== undefined) return { utilise: false, distribue: true, motif: verifie.motif };
  const telechargeMs = performance.now() - debut;
  let applique;
  try {
    applique = await appliquerLeDelta(backend, verifie.delta);
  } catch (erreur) {
    throw Object.assign(new Error(`delta non appliqué : ${erreur.message}`), {
      repliAFroid: true,
      cause: erreur,
    });
  }
  adapter.armerLaRepriseDistribuee();
  return {
    utilise: true,
    distribue: true,
    motif: null,
    etat: verifie.etat,
    transfereOctets: verifie.transfere,
    etatOctets: verifie.etat.byteLength,
    deltaBlocs: applique.blocs,
    telechargementMs: Number(telechargeMs.toFixed(1)),
    deltaMs: Number((performance.now() - debut - telechargeMs).toFixed(1)),
  };
}

/**
 * DÉMARRE par l'instantané distribué, et REBOOTE À FROID sur tout échec marqué `repliAFroid`.
 * Toute autre erreur remonte telle quelle : le repli n'absorbe que ce qu'il sait réparer.
 *
 * @param {(distribue: boolean) => Promise<object>} booter
 */
export async function demarrerAvecRepli(booter) {
  try {
    return await booter(true);
  } catch (erreur) {
    if (erreur?.repliAFroid !== true) throw erreur;
    const rendu = await booter(false);
    return { ...rendu, repliDistribue: erreur.message };
  }
}

/**
 * Ce que CE démarrage passe au boot pour une reprise distribuée, ou `null`.
 *
 * Seulement quand l'installation VIENT de verser la graine (`installee`) ET que le descripteur
 * sert un instantané : une distribution sans instantané, ou un coffre qui a déjà démarré, bootent
 * comme avant. Rien n'est jugé ici — la liaison l'est par `preparerLaRepriseDistribuee`.
 *
 * @param {{ descripteur: Record<string, any>, cmdline: string, manifesteV86: object,
 *           installee: boolean }} entrees
 */
export function distributionPourCeDemarrage({ descripteur, cmdline, manifesteV86, installee }) {
  // V4 est réservé aux paramètres : tant que les crochets ne les traitent pas, boot à froid.
  if (descripteur.descripteurVersion === 4) return null;
  if (installee !== true || descripteur.instantane === undefined) return null;
  return {
    instantane: descripteur.instantane,
    presente: liaisonPresente({ descripteur, cmdline, manifesteV86 }),
    prefixe: descripteur.prefixeDesArtefacts,
    disqueOctets: descripteur.graine.disqueOctets,
  };
}
