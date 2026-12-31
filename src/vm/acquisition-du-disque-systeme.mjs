// ACQUISITION du disque système : deux artefacts servis, un seul disque partitionné (#236, ADR 0041).
//
// Le guest boote sur `hda`. Jusqu'à cette tranche, `hda` était UN artefact — le rootfs nu, 385 Mio,
// monté par `root=/dev/sda`. Le paquet applicatif en devient la seconde partition, et ce module est
// l'endroit — le seul — où les octets venus du réseau deviennent ce disque.
//
// ## Un préfixe en RAM, et un paquet vérifié à la demande (#238)
//
// Les tailles sont connues du descripteur : le tampon est alloué jusqu’au paquet différé, ou à la
// taille du plan pour le repli RAM. Le rootfs est écrit directement à son décalage. Un intermédiaire
// puis recopier ferait cohabiter deux fois le rootfs — 770 Mio transitoires — sous un budget de
// 1,2 Gio (#67), et pour rien.
//
// ## L'empreinte avant l'usage, morceau par morceau
//
// Chaque morceau est haché PENDANT sa réception et confronté à ce que le descripteur déclare. Le
// refus est la règle du dépôt (ADR 0023, #123) et il a ici une conséquence propre : un rootfs
// substitué, c'est un noyau qui exécute autre chose ; un paquet substitué, c'est une application
// qui lit les données du coffre. L'empreinte du BLOC est prise à part, artefact par artefact, parce
// que c'est celle-là que la liaison de l'instantané porte (ADR 0024, `ARTEFACTS_DE_L_IMAGE`).

import { artefactAbsentHorsConnexion } from "./artefact-absent-hors-connexion.mjs";
import {
  DISQUE_SYSTEME_MAX_OCTETS,
  composerDisqueSysteme,
  ecrireTableDePartitions,
} from "./disque-compose.mjs";
import { ouvrirLeFluxDArtefact } from "./flux-d-artefact.mjs";
import { createSha256Stream } from "./sha256-stream.mjs";
import { PHASES_DU_BOOT, poserLaPhase } from "./phase-du-boot.mjs";

/**
 * TÉLÉCHARGE un morceau directement dans le tampon, à son décalage, en le hachant au passage.
 *
 * Un morceau COMPRESSÉ (gzip, #236 T2) est décompressé en flux par `ouvrirLeFluxDArtefact` : ce qui
 * est borné, rangé et haché ici est l'image DÉCOMPRESSÉE, comme avant. Rend les octets TRANSFÉRÉS.
 *
 * @param {{ tampon: Uint8Array, debut: number, morceau: { url: string, octets: number, sha256: string,
 *           compression?: string, transfertOctets?: number },
 *           nom: string, recuperer: typeof fetch }} parametres
 */
export async function verserLeMorceau({ tampon, debut, morceau, nom, recuperer }) {
  const { lecteur, clore } = await ouvrirLeFluxDArtefact(morceau, { nom, recuperer });
  const empreinte = createSha256Stream();
  let recu = 0;
  try {
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      if (value.byteLength === 0) continue;
      if (recu + value.byteLength > morceau.octets) {
        throw new Error(
          `Artefact ${nom} refusé : plus de ${morceau.octets} octets reçus — le descripteur annonce ${morceau.octets} octets.`,
        );
      }
      empreinte.update(value);
      tampon.set(value, debut + recu);
      recu += value.byteLength;
    }
  } catch (erreur) {
    void lecteur.cancel().catch(() => {});
    throw erreur;
  } finally {
    lecteur.releaseLock();
  }
  if (recu !== morceau.octets) {
    throw new Error(
      `Artefact ${nom} refusé : ${recu} octets reçus, le descripteur en annonce ${morceau.octets}.`,
    );
  }
  const obtenue = empreinte.digestHex();
  if (obtenue !== morceau.sha256) {
    throw new Error(
      `Artefact ${nom} refusé : empreinte ${obtenue}, le descripteur déclare ${morceau.sha256}.`,
    );
  }
  return clore(recu);
}

/**
 * Lance les flux d'un lot (cinq petits artefacts ou deux partitions). Les admissions restent
 * ordonnées pour le quota du magasin. Une empreinte répétée attend sa première acquisition.
 */
export async function acquerirParLot(morceaux, recuperer, acquerir) {
  const controleur = new AbortController();
  const recupererDansLeLot = (url, options) =>
    recuperer(url, { ...options, signal: controleur.signal });
  const enCours = [];
  const parEmpreinte = new Map();
  for (const morceau of morceaux) {
    const precedent = enCours.at(-1);
    const memeEmpreinte = parEmpreinte.get(morceau.sha256);
    const resultat = (async () => {
      if (memeEmpreinte !== undefined) await memeEmpreinte;
      controleur.signal.throwIfAborted();
      return acquerir(morceau, {
        recuperer: recupererDansLeLot,
        avantAdmission: async () => {
          await precedent;
          controleur.signal.throwIfAborted();
        },
      });
    })().catch((erreur) => {
      controleur.abort(erreur);
      throw erreur;
    });
    enCours.push(resultat);
    parEmpreinte.set(morceau.sha256, resultat);
  }
  // Le verrou du magasin reste tenu jusqu'à la fin des acquisitions, même en cas de refus.
  const termines = await Promise.allSettled(enCours);
  controleur.signal.throwIfAborted();
  return termines.map(({ value }) => value);
}

/**
 * SERT un morceau depuis le MAGASIN s'il y est et vérifié (#247), sinon le télécharge puis l'y range.
 *
 * Le magasin est un cache : une admission refusée ou en échec n'interrompt jamais l'acquisition,
 * elle est seulement relevée. Rend les octets transférés et ce qu'a fait le magasin.
 *
 * Un `servir` en échec ou abandonné à l'échéance a pu copier des tranches dans la plage : le
 * téléchargement la réécrit ENTIÈRE, et le magasin ne la touche plus (jeton annulé, #247).
 *
 * Exporté pour le téléchargement anticipé (#348), qui range chaque morceau dans un tampon à sa taille.
 */
export async function servirOuTelecharger({
  tampon,
  debut,
  morceau,
  nom,
  recuperer,
  magasin,
  horsConnexion = false,
  avantAdmission,
}) {
  const vue = tampon.subarray(debut, debut + morceau.octets);
  if (magasin && (await magasin.servir(morceau, vue).catch(() => false))) {
    return { transfere: 0, magasin: "servi" };
  }
  // Hors connexion, le magasin est la seule source : un manque est un refus typé, jamais un
  // téléchargement tenté (#247, D1g). La plage a pu être touchée par `servir` : le disque est abandonné.
  if (horsConnexion) {
    throw artefactAbsentHorsConnexion(`le ${nom}`, "manque à la réserve");
  }
  // Le morceau vient du RÉSEAU : la phase le dit, et seulement dans ce cas (#348).
  poserLaPhase(PHASES_DU_BOOT.telechargement);
  const transfere = await verserLeMorceau({ tampon, debut, morceau, nom, recuperer });
  if (!magasin) return { transfere, magasin: "absent" };
  await avantAdmission?.();
  try {
    await magasin.admettre({ sha256: morceau.sha256, octets: vue, racine: morceau.racine });
    return { transfere, magasin: "admis" };
  } catch (erreur) {
    return { transfere, magasin: erreur?.code ?? "echec" };
  }
}

/**
 * PLAN du disque, REFUSÉ s'il dépasse le budget de mémoire.
 *
 * Le contrôle vit ici et pas seulement dans la forme du descripteur : ce tampon est alloué sur des
 * tailles ANNONCÉES, avant le premier octet reçu, et il vit en RAM pour toute la session. Sans cette
 * borne, un descripteur ou un appelant fautif rendait un `RangeError` nu, hors de tout budget
 * (#67, ADR 0010 ; revue de sécurité de la PR #237, constat 4).
 */
function planSousBudget({ rootfs, paquet }) {
  const plan = composerDisqueSysteme({
    rootfsOctets: rootfs.octets,
    paquetOctets: paquet.octets,
  });
  if (plan.octets > DISQUE_SYSTEME_MAX_OCTETS) {
    throw new Error(
      `Disque système refusé : ${plan.octets} octets dépassent le plafond de ${DISQUE_SYSTEME_MAX_OCTETS} octets (budget de mémoire, #67).`,
    );
  }
  return plan;
}

// Avant d'allouer le rootfs : un paquet absent est téléchargé et admis, puis son tampon
// temporaire est libéré. Si OPFS manque ou refuse l'admission, le repli garde les octets vérifiés.
async function preparerPaquet({ paquet, magasin, recuperer, horsConnexion }) {
  if (!paquet.racine || !magasin?.ouvrirLecture) return null;
  const ouvrir = () => magasin.ouvrirLecture(paquet).catch(() => null);
  const lecture = await ouvrir();
  if (lecture) return { lecture, mesures: { transfere: 0, magasin: "servi" } };
  const memoire = new Uint8Array(paquet.octets);
  const mesures = await servirOuTelecharger({
    tampon: memoire,
    debut: 0,
    morceau: paquet,
    nom: "paquet",
    magasin,
    recuperer,
    horsConnexion,
  });
  const apresAdmission = await ouvrir();
  return apresAdmission ? { lecture: apresAdmission, mesures } : { memoire, mesures };
}

async function remplirDisque({
  tampon,
  plan,
  rootfs,
  paquet,
  preparation,
  recuperer,
  magasin,
  horsConnexion,
}) {
  const morceaux = [
    { ...rootfs, nom: "rootfs" },
    { ...paquet, nom: "paquet" },
  ];
  const acquerir = (morceau, options) =>
    servirOuTelecharger({
      tampon,
      magasin,
      recuperer,
      horsConnexion,
      debut: plan[morceau.nom].debut,
      morceau,
      nom: morceau.nom,
      ...options,
    });
  if (preparation) {
    const parRootfs = await acquerir(morceaux[0]);
    if (preparation.memoire) tampon.set(preparation.memoire, plan.paquet.debut);
    return [parRootfs, preparation.mesures];
  }
  // Le repli direct conserve les flux disjoints de main et leur ordre d'admission.
  return horsConnexion
    ? [await acquerir(morceaux[0]), await acquerir(morceaux[1])]
    : acquerirParLot(morceaux, recuperer, acquerir);
}

/**
 * ACQUIERT le disque système : préfixe RAM et paquet différé ou RAM, table de partitions écrite.
 *
 * Rend le tampon, le plan, et les vues RAM ou le lecteur authentifié du paquet.
 * L’identité d’image reste celle du descripteur ; chaque tranche différée est vérifiée à sa lecture.
 *
 * @param {{ rootfs: { url: string, octets: number, sha256: string },
 *           paquet: { url: string, octets: number, sha256: string },
 *           recuperer?: typeof fetch,
 *           magasin?: ReturnType<typeof import("./magasin-d-artefacts.mjs").creerMagasinDArtefacts>,
 *           horsConnexion?: boolean }} options
 *   `horsConnexion` : seul le magasin répond ; un manque est `VAULT_COQUILLE_HORS_LIGNE_ARTEFACT_ABSENT`.
 */
export async function acquerirLeDisqueSysteme({
  rootfs,
  paquet,
  recuperer = globalThis.fetch,
  magasin,
  horsConnexion = false,
}) {
  const debut = Date.now();
  const plan = planSousBudget({ rootfs, paquet });
  const preparation = await preparerPaquet({ paquet, magasin, recuperer, horsConnexion });
  const tampon = new Uint8Array(preparation?.lecture ? plan.paquet.debut : plan.octets);

  const [parRootfs, parPaquet] = await remplirDisque({
    tampon,
    plan,
    rootfs,
    paquet,
    preparation,
    recuperer,
    magasin,
    horsConnexion,
  });
  const transfereOctets = parRootfs.transfere + parPaquet.transfere;

  ecrireTableDePartitions(plan, tampon);

  return resultatDuDisque({
    tampon,
    plan,
    rootfs,
    paquet,
    preparation,
    parRootfs,
    parPaquet,
    transfereOctets,
    debut,
  });
}

function resultatDuDisque({
  tampon,
  plan,
  rootfs,
  paquet,
  preparation,
  parRootfs,
  parPaquet,
  transfereOctets,
  debut,
}) {
  return {
    tampon,
    plan,
    vues: {
      rootfs: tampon.subarray(plan.rootfs.debut, plan.rootfs.debut + rootfs.octets),
      paquet:
        preparation?.lecture ??
        tampon.subarray(plan.paquet.debut, plan.paquet.debut + paquet.octets),
    },
    // Rootfs vérifié intégralement ; paquet vérifié en RAM ou lié à sa liste authentifiée.
    // En différé, l’intégrité des octets est exigée à chaque chargement de tranche (#238).
    empreintesVerifiees: { rootfs: rootfs.sha256, paquet: paquet.sha256 },
    mesures: {
      transfereOctets,
      disqueOctets: plan.octets,
      paquetDiffere: Boolean(preparation?.lecture),
      acquisitionMs: Date.now() - debut,
      magasin: { rootfs: parRootfs.magasin, paquet: parPaquet.magasin },
    },
  };
}
