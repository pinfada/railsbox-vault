// Le TÉLÉCHARGEMENT ANTICIPÉ des artefacts du premier démarrage (#348).
//
// Le premier démarrage téléchargeait, vérifiait et décompressait ses artefacts — wasm, BIOS, VGA BIOS,
// noyau, initrd, rootfs, paquet : 207 Mio servis — au clic sur « Démarrer », à l'étape 4. Ce module fait
// ce travail PLUS TÔT, pendant que la personne choisit sa phrase et recopie son code, et le range au
// magasin d'artefacts (#247, ADR 0044). L'étape 4 n'y gagne rien d'autre qu'un magasin rempli : elle
// relit, revérifie et sert, par le chemin qui existait déjà.
//
// ## Ce qu'il ne fait PAS
//
//  - Il ne crée ni n'ouvre aucun coffre, ne lit ni n'écrit aucun volume, et ne touche aucune clé : ses
//    seules écritures sont celles du magasin, sous `vault-artefacts/`.
//  - Il ne juge rien que l'étape 4 croirait sur parole : un artefact n'est rangé qu'après la même
//    vérification qu'au boot (épingle, taille, empreinte), et le boot le revérifie en le servant.
//  - Il ne télécharge pas « pour rien » : sans magasin, sans place pour tout ranger, ou si tout y est
//    déjà, il ne demande aucun octet au réseau. L'étape 4 fait alors ce qu'elle faisait avant.
//  - Il ne prend pas la place d'une autre acquisition : sous le verrou des artefacts, PRIS seulement
//    s'il est libre (`verrou-des-artefacts.mjs`).
//
// ## Reprise
//
// Les petits arrivent en parallèle ; les gros restent séquentiels, et chacun n'est rangé qu'ENTIER (le `.partiel` est renommé en
// dernier, ADR 0044). Interrompu — onglet fermé, rechargement de l'étape 3 —, il laisse au magasin ce
// qu'il a fini ; la fois suivante, `contient` le voit et il passe à l'artefact suivant. L'artefact en
// cours recommence depuis le début : il n'y a pas de reprise à l'octet.

import {
  PETITS_ARTEFACTS,
  acquerirUnPetit,
  epinglesDuRuntime,
} from "./acquisition-des-artefacts.mjs";
import { acquerirParLot, servirOuTelecharger } from "./acquisition-du-disque-systeme.mjs";
import {
  MARGE_RESERVEE_AU_VOLUME,
  admissionSelonLeBudget,
  ouvrirLeMagasinOpfs,
} from "./magasin-opfs.mjs";
import { bindNavigatorStorage, createStorageBudget } from "./storage-budget.mjs";
import { siLeVerrouEstLibre } from "./verrou-des-artefacts.mjs";

/** Ce que le téléchargement anticipé a fait, en un mot. */
export const ISSUES_DU_PRECHARGEMENT = Object.freeze({
  fait: "fait",
  dejaPresent: "deja-present",
  sansMagasin: "sans-magasin",
  stockageIndisponible: "stockage-indisponible",
  placeInsuffisante: "place-insuffisante",
  occupe: "occupe",
});

/** Le préchargement partage les E/S avec la création du volume ; le boot garde ses 20 s. */
export const DELAI_DU_PRECHARGEMENT_MAGASIN_MS = 60_000;

/** Branche le magasin et son budget ; `instantane` contient le préfixe et les morceaux du descripteur. */
export function prechargerLeRuntime(
  runtime,
  { volumeOctets = 0, recuperer, signal, instantane } = {},
) {
  const stockage = globalThis.navigator?.storage;
  const peutAdmettre = admissionSelonLeBudget(
    createStorageBudget(bindNavigatorStorage(stockage)),
    Math.max(MARGE_RESERVEE_AU_VOLUME, volumeOctets),
  );
  return prechargerLesArtefacts({
    runtime,
    instantane,
    manifeste: runtime.manifesteV86,
    magasin: ouvrirLeMagasinOpfs({
      stockage,
      peutAdmettre,
      delaiMs: DELAI_DU_PRECHARGEMENT_MAGASIN_MS,
    }),
    peutAdmettre,
    recuperer,
    signal,
  });
}

/** Les sept artefacts, dans l'ordre où le boot les lit, avec ce que leur acquisition demande. */
function artefactsAPrecharger(runtime, pins) {
  const petits = PETITS_ARTEFACTS.filter(
    (nom) => pins[nom] !== null && pins[nom] !== undefined,
  ).map((nom) => ({ nom, sha256: pins[nom].sha256, octets: pins[nom].octets, url: runtime[nom] }));
  const disque = ["rootfs", "paquet"].map((nom) => ({ nom, ...runtime.disqueSysteme[nom] }));
  return [...petits, ...disque];
}

/** Un artefact acquis, et ce que le magasin en a fait ; son échec n'arrête pas les suivants. */
async function precharger(
  artefact,
  { pins, magasin, recuperer, signal, avantAdmission: attendre },
) {
  signal?.throwIfAborted();
  const avantAdmission = async () => {
    signal?.throwIfAborted();
    await attendre?.();
    signal?.throwIfAborted();
  };
  try {
    if (PETITS_ARTEFACTS.includes(artefact.nom)) {
      const acquis = await acquerirUnPetit({
        nom: artefact.nom,
        url: artefact.url,
        pin: pins[artefact.nom],
        magasin,
        recuperer,
        avantAdmission,
      });
      return acquis.magasin;
    }
    const tampon = new Uint8Array(artefact.octets);
    const acquis = await servirOuTelecharger({
      tampon,
      debut: 0,
      morceau: artefact,
      nom: artefact.nom,
      recuperer,
      magasin,
      avantAdmission,
    });
    return acquis.magasin;
  } catch {
    signal?.throwIfAborted();
    // Refusé, coupé, altéré : rien n'est rangé, et l'étape 4 le redemandera — et dira, elle, pourquoi.
    return "echec";
  }
}

async function manquants(artefacts, magasin, signal) {
  const absents = [];
  for (const artefact of artefacts) {
    signal?.throwIfAborted();
    if (!(await magasin.contient(artefact))) absents.push(artefact);
  }
  return absents;
}

/** Une lecture du stockage peut finir après l'annulation, sans retenir le verrou du boot. */
async function attendreLaLecture(lecture, signal) {
  if (signal === undefined) return lecture;
  let annuler;
  const interrompue = new Promise((_, rejeter) => {
    annuler = () => rejeter(signal.reason);
    if (signal.aborted) annuler();
    else signal.addEventListener("abort", annuler, { once: true });
  });
  try {
    return await Promise.race([lecture, interrompue]);
  } finally {
    signal.removeEventListener("abort", annuler);
  }
}

/**
 * PRÉCHARGE au magasin les artefacts que le descripteur nomme, sous le verrou s'il est libre.
 *
 * @param {{ runtime: Record<string, any>, manifeste: { artifacts: object[] },
 *           magasin: object | null, peutAdmettre: (octets: number) => Promise<boolean>,
 *           instantane?: { prefixe: string, etat: object, delta: object },
 *           recuperer?: typeof fetch, verrous?: LockManager | null, signal?: AbortSignal }} entrees
 * @returns {Promise<{ issue: string, artefacts?: Record<string, string> }>}
 */
export async function prechargerLesArtefacts({
  runtime,
  instantane,
  manifeste,
  magasin,
  peutAdmettre,
  recuperer = globalThis.fetch,
  verrous = globalThis.navigator?.locks ?? null,
  signal,
}) {
  if (magasin === null) return { issue: ISSUES_DU_PRECHARGEMENT.sansMagasin };
  const recupererAnnulable = (url, options) =>
    recuperer(url, {
      ...options,
      signal:
        signal && options?.signal
          ? AbortSignal.any([signal, options.signal])
          : (signal ?? options?.signal),
    });
  const bilan = await siLeVerrouEstLibre(
    () =>
      prechargerSousLeVerrou({
        runtime,
        instantane,
        pins: epinglesDuRuntime(runtime, manifeste),
        magasin,
        peutAdmettre,
        recuperer: recupererAnnulable,
        signal,
      }),
    { verrous },
  );
  return bilan ?? { issue: ISSUES_DU_PRECHARGEMENT.occupe };
}

async function prechargerSousLeVerrou(contexte) {
  const { runtime, pins, instantane } = contexte;
  const coeur = await prechargerLeLot(artefactsAPrecharger(runtime, pins), contexte);
  const disponible = [ISSUES_DU_PRECHARGEMENT.fait, ISSUES_DU_PRECHARGEMENT.dejaPresent];
  if (!instantane || !disponible.includes(coeur.issue)) return coeur;
  // Le cœur est rangé AVANT de mesurer la place restante : l'instantané ne peut pas le priver de quota.
  if (Object.values(coeur.artefacts ?? {}).some((statut) => !["admis", "servi"].includes(statut))) {
    return coeur;
  }
  const morceaux = ["delta", "etat"].map((cle) => ({
    ...instantane[cle],
    nom: `instantane.${cle}`,
    url: `${instantane.prefixe}${instantane[cle].nom}`,
  }));
  const suite = await prechargerLeLot(morceaux, contexte);
  if (suite.issue !== ISSUES_DU_PRECHARGEMENT.fait) return coeur;
  return { issue: suite.issue, artefacts: { ...coeur.artefacts, ...suite.artefacts } };
}

/** Les petits en parallèle, admissions ordonnées ; un seul gros tampon vivant à la fois (#67). */
async function prechargerEnOrdre(absents, contexte) {
  const petits = absents.filter(({ nom }) => PETITS_ARTEFACTS.includes(nom));
  const resultats = await acquerirParLot(petits, contexte.recuperer, (artefact, options) =>
    precharger(artefact, { ...contexte, ...options }),
  );
  const artefacts = Object.fromEntries(petits.map(({ nom }, i) => [nom, resultats[i]]));
  for (const artefact of absents.filter(({ nom }) => !PETITS_ARTEFACTS.includes(nom))) {
    contexte.signal?.throwIfAborted();
    artefacts[artefact.nom] = await precharger(artefact, contexte);
  }
  contexte.signal?.throwIfAborted();
  return artefacts;
}

async function prechargerLeLot(candidats, contexte) {
  const { magasin, peutAdmettre, signal } = contexte;
  let absents;
  try {
    absents = await attendreLaLecture(manquants(candidats, magasin, signal), signal);
  } catch {
    signal?.throwIfAborted();
    // Le stockage ne répond pas : rien ne serait rangé, rien n'est demandé.
    return { issue: ISSUES_DU_PRECHARGEMENT.stockageIndisponible };
  }
  signal?.throwIfAborted();
  if (absents.length === 0) return { issue: ISSUES_DU_PRECHARGEMENT.dejaPresent };
  const total = absents.reduce((somme, artefact) => somme + artefact.octets, 0);
  const placeDisponible = peutAdmettre(total).catch(() => false);
  if (!(await attendreLaLecture(placeDisponible, signal))) {
    return { issue: ISSUES_DU_PRECHARGEMENT.placeInsuffisante };
  }
  const artefacts = await prechargerEnOrdre(absents, contexte);
  return { issue: ISSUES_DU_PRECHARGEMENT.fait, artefacts };
}
