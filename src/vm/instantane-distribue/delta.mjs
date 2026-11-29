// Le DELTA du disque de données d'un instantané distribué (#349, ADR 0057, décision 1).
//
// Le boot de fabrication écrit sur `hdb` : rejeu du journal ext4, migrations, cluster PostgreSQL,
// fichiers que Rails crée. Ces blocs sont dans la MÉMOIRE capturée — le cache de pages du guest les
// tient pour écrits, et son système de fichiers les a comptés. Sous Node, `hdb` était un fichier
// dont v86 gardait les écritures dans l'état ; dans le navigateur, `hdb` est le volume OPFS chiffré,
// et l'état n'en porte que la LIAISON. Les blocs écrits sont donc distribués À PART, et appliqués au
// volume, après la graine et avant la restauration. Sans eux, la mémoire décrirait un disque que le
// volume ne porte pas, et le premier `fsync` le corromprait.
//
// ## Format (petit-boutiste)
//
//   0   8 octets  marque « VLTDELT1 »
//   8   u32       version (1)
//   12  u32       taille d'un bloc (4096 : la page du guest et le bloc d'ext4)
//   16  u64       taille du disque décrit, en octets
//   24  u32       nombre de blocs
//   28  …         pour chaque bloc, par index STRICTEMENT croissant : u32 index, puis le bloc
//
// La longueur est EXACTE : un octet de moins ou de plus est refusé. L'empreinte du fichier entier
// est celle que le descripteur déclare (`instantane.delta.sha256`), confrontée avant le décodage.

export const BLOC_DU_DELTA = 4096;
const MARQUE = "VLTDELT1";
const VERSION = 1;
const EN_TETE = 28;
const ENTREE = 4 + BLOC_DU_DELTA;

/** Les blocs ne sont flushés que par paliers : une génération du journal plafonne à 16 Mio. */
const PALIER_PAR_DEFAUT = 4 * 1024 * 1024;

function refus(message) {
  return new Error(`Delta du disque de données refusé : ${message}`);
}

/**
 * ENCODE un delta. `blocs` associe un index de bloc à ses octets (un bloc entier).
 *
 * @param {{ disqueOctets: number, blocs: Map<number, Uint8Array> }} entrees
 */
export function encoderLeDelta({ disqueOctets, blocs }) {
  const index = [...blocs.keys()].sort((a, b) => a - b);
  const sortie = new Uint8Array(EN_TETE + index.length * ENTREE);
  const vue = new DataView(sortie.buffer);
  sortie.set(new TextEncoder().encode(MARQUE), 0);
  vue.setUint32(8, VERSION, true);
  vue.setUint32(12, BLOC_DU_DELTA, true);
  vue.setBigUint64(16, BigInt(disqueOctets), true);
  vue.setUint32(24, index.length, true);
  index.forEach((numero, rang) => {
    const debut = EN_TETE + rang * ENTREE;
    const octets = blocs.get(numero);
    if (octets.byteLength !== BLOC_DU_DELTA) throw refus(`bloc ${numero} incomplet`);
    vue.setUint32(debut, numero, true);
    sortie.set(octets, debut + 4);
  });
  return sortie;
}

function lireLEnTete(octets, disqueOctets) {
  if (octets.byteLength < EN_TETE) throw refus("longueur inférieure à l'en-tête");
  if (new TextDecoder().decode(octets.subarray(0, 8)) !== MARQUE) throw refus("marque inconnue");
  const vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  if (vue.getUint32(8, true) !== VERSION) throw refus("version inconnue");
  if (vue.getUint32(12, true) !== BLOC_DU_DELTA) throw refus("taille de bloc inattendue");
  const decrit = Number(vue.getBigUint64(16, true));
  if (decrit !== disqueOctets) {
    throw refus(`il décrit un disque de ${decrit} octets, le volume en porte ${disqueOctets}`);
  }
  const nombre = vue.getUint32(24, true);
  if (octets.byteLength !== EN_TETE + nombre * ENTREE) {
    throw refus(
      `longueur ${octets.byteLength}, ${nombre} bloc(s) en exigent ${EN_TETE + nombre * ENTREE}`,
    );
  }
  return { vue, nombre };
}

/**
 * DÉCODE et VALIDE un delta, sans rien écrire. Rend des VUES sur les blocs, jamais des copies.
 *
 * @param {Uint8Array} octets @param {{ disqueOctets: number }} attendu
 * @returns {{ blocs: { index: number, octets: Uint8Array }[] }}
 */
export function decoderLeDelta(octets, { disqueOctets }) {
  const { vue, nombre } = lireLEnTete(octets, disqueOctets);
  const blocs = [];
  let precedent = -1;
  for (let rang = 0; rang < nombre; rang += 1) {
    const debut = EN_TETE + rang * ENTREE;
    const index = vue.getUint32(debut, true);
    if (index <= precedent) throw refus("les index de blocs ne sont pas strictement croissants");
    if ((index + 1) * BLOC_DU_DELTA > disqueOctets) throw refus(`bloc ${index} hors du disque`);
    blocs.push({ index, octets: octets.subarray(debut + 4, debut + ENTREE) });
    precedent = index;
  }
  return { blocs };
}

/**
 * APPLIQUE un delta décodé au volume, par plages contiguës, avec une barrière par palier et une
 * dernière à la fin. Rend le nombre de blocs et d'octets écrits.
 *
 * @param {{ write: (offset: number, octets: Uint8Array) => Promise<void>, flush: () => Promise<void> }} backend
 * @param {{ blocs: { index: number, octets: Uint8Array }[] }} delta
 */
export async function appliquerLeDelta(backend, delta, { palierOctets = PALIER_PAR_DEFAUT } = {}) {
  let depuisLaBarriere = 0;
  let ecrits = 0;
  const parPlage = Math.max(1, Math.min(64, Math.floor(palierOctets / BLOC_DU_DELTA)));
  for (const plage of plagesContigues(delta.blocs, parPlage)) {
    await backend.write(plage.debut, plage.octets);
    ecrits += plage.octets.byteLength;
    depuisLaBarriere += plage.octets.byteLength;
    if (depuisLaBarriere >= palierOctets) {
      await backend.flush();
      depuisLaBarriere = 0;
    }
  }
  await backend.flush();
  return { blocs: delta.blocs.length, octets: ecrits };
}

/** Regroupe les blocs contigus en plages d'au plus `parPlage` blocs (64, soit 256 Kio, au plus). */
function* plagesContigues(blocs, parPlage) {
  let courant = [];
  const emettre = () => {
    const octets = new Uint8Array(courant.length * BLOC_DU_DELTA);
    courant.forEach((bloc, rang) => octets.set(bloc.octets, rang * BLOC_DU_DELTA));
    return { debut: courant[0].index * BLOC_DU_DELTA, octets };
  };
  for (const bloc of blocs) {
    const suit = courant.length > 0 && bloc.index === courant.at(-1).index + 1;
    if (courant.length > 0 && (!suit || courant.length === parPlage)) {
      yield emettre();
      courant = [];
    }
    courant.push(bloc);
  }
  if (courant.length > 0) yield emettre();
}
