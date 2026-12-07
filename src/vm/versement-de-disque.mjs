// VERSEMENT d'un disque applicatif dans un volume, en flux.
//
// Extrait de `public/vm/reference-worker-phases-volume.mjs` par #163 : le banc n'est plus seul à
// verser un disque dans OPFS. La coquille de produit INSTALLE l'application dans son volume au
// premier démarrage (ADR 0030, décision 1, étape 3), et une seconde copie de cette boucle aurait
// divergé de la première au premier correctif — le versement est exactement le genre de geste dont
// une divergence ne se voit qu'une fois le disque tronqué.
//
// Ce module ne décide rien : il ne crée aucun volume, n'en ferme aucun, n'écrit aucun manifeste.
// L'atomicité de la création — « un volume naît ANONYME, son manifeste n'est inscrit qu'une fois le
// disque écrit et flushé » — appartient à l'appelant, des deux côtés.

import { creationContinue } from "./opfs-volume-ouverture.mjs";
import { creerCederLaMain } from "./ceder-la-main.mjs";
import { ouvrirLeFluxDArtefact } from "./flux-d-artefact.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";

/** Taille d'une tranche d'écriture : un mébioctet, multiple de tout secteur du dépôt. */
const TRANCHE_D_ECRITURE_OCTETS = 1 << 20;

/**
 * Granularité du SAUT DES BLOCS NULS : la taille de bloc d'ext4 et celle d'une page du guest.
 *
 * Plus fin, le test de nullité coûterait plus que l'écriture qu'il évite ; plus grossier, un bloc
 * presque vide serait écrit pour quelques octets utiles.
 */
const BLOC_DE_NULLITE_OCTETS = 4096;

/** Vrai si tous les octets de la vue sont nuls. */
function estNul(vue) {
  for (let index = 0; index < vue.byteLength; index += 1) {
    if (vue[index] !== 0) return false;
  }
  return true;
}

/** La prochaine frontière ABSOLUE de tranche strictement après `position`. */
function alignementSuivant(position) {
  return (Math.floor(position / TRANCHE_D_ECRITURE_OCTETS) + 1) * TRANCHE_D_ECRITURE_OCTETS;
}

/**
 * Verse une réponse HTTP dans le backend, morceau par morceau, et franchit une barrière à la fin.
 *
 * Aucun morceau n'est conservé : c'est ce qui borne la surmémoire du versement, quelle que soit la
 * taille du disque — un demi-gibioctet passe sans qu'un tampon d'un demi-gibioctet existe jamais.
 *
 * Rend le nombre d'octets RÉELLEMENT écrits, que l'appelant confronte à la taille annoncée : un flux
 * tronqué ne doit pas produire un volume qui se croit complet.
 *
 * ## Et l'EMPREINTE de ce qui a été écrit (#181, revue de sécurité de la PR #184)
 *
 * Le chemin historique RELÂCHE le fichier, et la datation le rouvre : entre les deux, personne
 * ne le tient. L'empreinte est prise ICI, c'est-à-dire **encore sous l'exclusivité du versement**, et
 * c'est tout ce qui la distingue d'une relecture quelconque — elle constate ce que CE geste a laissé,
 * à un instant où aucun tiers n'a pu écrire. `daterLaCreation` la confronte à ce qu'il trouve avant
 * d'écrire la racine initiale ; sans elle, la datation bénirait des octets sans savoir d'où ils
 * viennent.
 *
 * Un backend qui ne sait pas la calculer — l'ACCÈS BRUT d'un volume au format antérieur, qui n'a ni
 * en-tête ni région à hacher — rend `null`, et ce chemin-là ne date aucune création.
 *
 * La fermeture du backend n'est PAS faite ici : elle appartient au `finally` de l'appelant, qui doit
 * fermer même quand le flux échoue. L'empreinte, elle, doit être prise AVANT cette fermeture, et
 * c'est pourquoi elle est prise ici plutôt que laissée à l'appelant.
 *
 * Depuis #408, une naissance explicitement continue conserve son handle jusqu'au manifeste.
 * Sa capacité, attribuée par l'ouvreur, dispense de cette empreinte de liaison ; ni l'empreinte
 * de la SOURCE, ni la barrière, ni les compteurs ne sont dispensés. Sans cette capacité, le
 * comportement historique reste obligatoire.
 *
 * ## Et l'EMPREINTE de la SOURCE (#236)
 *
 * `empreinteAttendue` fait de ce geste un CONTRÔLE : les octets reçus sont hachés en passant, et un
 * écart lève AVANT la barrière — le volume reste anonyme, rien n'est daté, l'installation s'arrête.
 * Sans cette option, l'empreinte est calculée et rendue quand même : un appelant qui ne compare pas
 * n'est pas privé de la valeur qui lui permettrait de le faire.
 *
 * @param {{ write: (offset: number, octets: Uint8Array) => Promise<unknown>,
 *           flush: () => Promise<unknown>,
 *           empreinteDuFichier?: () => Promise<string> }} backend
 * @param {string} url
 * @param {{ recuperer?: typeof fetch, sauterLesBlocsNuls?: boolean,
 *           empreinteAttendue?: string | null }} [options]
 * @returns {Promise<{ ecrits: number, empreinte: string | null, empreinteSource: string,
 *                     scellements: { volume: number, journal: number } | null }>}
 */
export async function verserFluxDansVolume(backend, url, options = {}) {
  const {
    recuperer = globalThis.fetch,
    sauterLesBlocsNuls = false,
    empreinteAttendue = null,
    compression = null,
    transfertOctets = null,
    octetsMax = Number.POSITIVE_INFINITY,
  } = options;
  exigerUnVolumeNeuf(backend, { sauterLesBlocsNuls });
  // Une graine COMPRESSÉE (gzip, #236 T2) est décompressée en flux ; tout ce qui suit — saut des blocs
  // nuls, empreinte de la source, barrière — porte sur l'image DÉCOMPRESSÉE, comme avant.
  const { lecteur, clore } = await ouvrirLeFluxDArtefact(
    { url, compression, transfertOctets, sha256: empreinteAttendue ?? undefined },
    { nom: "disque applicatif", recuperer },
  );
  const { ecrits: offset, empreinteSource } = await lireLeFlux(lecteur, backend, {
    sauterLesBlocsNuls,
    octetsMax,
  });
  const transferes = clore(offset);
  // L'empreinte est confrontée AVANT la barrière : un versement qui ne correspond pas à ce que
  // l'origine déclare ne doit pas être rendu durable, et surtout pas être daté ensuite comme une
  // création réussie. Le volume reste ANONYME, donc non ouvrable en écriture.
  if (empreinteAttendue !== null && empreinteSource !== empreinteAttendue) {
    throw new Error(
      `Versement refusé : les octets reçus de ${url} ont pour empreinte ${empreinteSource}, ` +
        `l'origine en déclare ${empreinteAttendue}.`,
    );
  }
  await backend.flush();
  const empreinte =
    !creationContinue(backend) && typeof backend.empreinteDuFichier === "function"
      ? await backend.empreinteDuFichier()
      : null;
  // Le COMPTE des scellements, rendu pour la même raison que l'empreinte : cette session se ferme
  // sans écrire de racine, et ce qu'elle a consommé sous la clé du volume ne vit nulle part
  // ailleurs. La datation le REPORTE ; sans lui, elle ne reprendrait que le compteur de la
  // naissance et perdrait tout le versement (revue de format de la PR #186, constat 2).
  const scellements = backend.scellementsCumules ?? null;
  return { ecrits: offset, empreinte, empreinteSource, scellements, transferes };
}

/**
 * La GARDE « volume neuf » (revue de sécurité de la PR #237, constat 8 ; ADR 0042).
 *
 * Sauter les blocs nuls n'est juste que sur un volume qui vient de NAÎTRE, donc scellé à zéro : sur un volume habité, les octets
 * anciens resteraient là où la source veut des zéros (la sonde de la revue en a compté 8 192). La
 * propriété vivait dans la discipline de l'appelant, à deux modules d'ici ; elle est désormais EXIGÉE
 * du backend, qui seul sait dire « je viens de naître » (`naissance`, posé par `openOpfsVolume`). Un
 * backend qui ne le dit pas n'est pas neuf.
 */
function exigerUnVolumeNeuf(backend, { sauterLesBlocsNuls }) {
  if (sauterLesBlocsNuls && backend.naissance !== true) {
    throw new Error(
      "Versement refusé : un versement qui n'écrit pas les zéros exige un volume NEUF, et ce " +
        "volume ne se déclare pas né de cette ouverture — ses anciens octets resteraient en place.",
    );
  }
}

/**
 * LIT le flux jusqu'au bout, écrit ce qu'il porte, et hache ce qu'il a reçu.
 *
 * Extrait de `verserFluxDansVolume` pour rester sous le plafond de fonction (#93) : le versement est
 * un enchaînement de décisions — acquisition, écriture, empreinte, barrière —, la boucle n'en est
 * qu'une.
 */
async function lireLeFlux(reader, backend, { sauterLesBlocsNuls, octetsMax }) {
  // Un flux déjà en mémoire se lit en microtâches : la boucle cède la main entre deux tranches, pour
  // que le battement du Worker continue de battre pendant le versement (#192, I1).
  const cederLaMain = creerCederLaMain();
  // L'empreinte de la SOURCE, prise sur les octets REÇUS, morceau par morceau : c'est elle que
  // l'origine déclare, et la seule qui dise que ce volume porte bien CE disque-là (#236).
  const empreinteDeLaSource = createSha256Stream();
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.byteLength === 0) continue;
    // L'ANTI-BOMBE : une graine compressée de quelques kibioctets peut se décompresser sans fin, et
    // des zéros sautés n'atteindraient jamais la borne du volume. La taille annoncée est la borne.
    if (offset + value.byteLength > octetsMax) {
      throw new Error(`Versement refusé : plus de ${octetsMax} octets décompressés reçus.`);
    }
    empreinteDeLaSource.update(value);
    // Un morceau du flux peut peser des dizaines de mébioctets, et son chiffrement est synchrone : il
    // est écrit par TRANCHES alignées sur une frontière absolue d'un mébioctet — donc de secteur —,
    // si bien qu'aucun secteur n'est coupé par une tranche et qu'aucun octet écrit ne change.
    for (let lu = 0; lu < value.byteLength;) {
      const fin = Math.min(value.byteLength, alignementSuivant(offset + lu) - offset);
      await ecrireLaTranche(backend, offset + lu, value.subarray(lu, fin), sauterLesBlocsNuls);
      lu = fin;
      await cederLaMain();
    }
    offset += value.byteLength;
  }
  return { ecrits: offset, empreinteSource: empreinteDeLaSource.digestHex() };
}

/**
 * ÉCRIT une tranche, en sautant les blocs entièrement NULS quand l'appelant le demande.
 *
 * Un volume neuf scellé se relit à ZÉRO (ADR 0041) : écrire un bloc nul revient à chiffrer 4 096
 * zéros pour obtenir ce que la lecture rend déjà. Sur une graine de 512 Mio dont 118 sont utiles,
 * c'est l'essentiel du coût de l'installation.
 *
 * Ce saut ne vaut QUE pour un volume neuf : appliqué à un volume qui porte déjà des données, il
 * laisserait en place ce que la source voulait effacer. C'est pourquoi il est demandé par
 * l'installation — qui vient de créer le volume — et jamais par défaut.
 */
async function ecrireLaTranche(backend, offset, octets, sauterLesBlocsNuls) {
  if (!sauterLesBlocsNuls) {
    await backend.write(offset, octets);
    return;
  }
  for (let debut = 0; debut < octets.byteLength; debut += BLOC_DE_NULLITE_OCTETS) {
    const fin = Math.min(octets.byteLength, debut + BLOC_DE_NULLITE_OCTETS);
    const bloc = octets.subarray(debut, fin);
    if (estNul(bloc)) continue;
    await backend.write(offset + debut, bloc);
  }
}
