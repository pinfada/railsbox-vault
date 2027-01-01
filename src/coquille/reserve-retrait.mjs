// Le GESTE « Retirer la copie hors connexion » (#299, ADR 0048 § 11) : `unregister()` ET suppression des
// caches (`unregister()` seul laisse le cache, et la page courante reste contrôlée jusqu'à sa navigation).
//
// Il est BORNÉ À LA COQUILLE, et c'est une exigence du second contre-examen :
//  - l'INSCRIPTION de la coquille : celle dont la portée est la racine de l'origine ET dont le `scriptURL` d'un
//    des Workers (actif, en attente, installant) est le script de la coquille, retrouvée par
//    `getRegistration("/")`, sinon par `ready`, puis VÉRIFIÉE sur son `scriptURL` avant `unregister()`. JAMAIS
//    `getRegistrations()` suivi d'une désinscription de toutes : une inscription distincte survit ;
//  - les caches dont le nom commence par `reserve-` (et les anciens préfixes NOMMÉS) : un cache d'un autre
//    nom de la même origine survit.
//
// Il ne laisse JAMAIS un Service Worker inscrit sans son cache (#561) : ce Worker refuserait la page d'accueil
// (`RESERVE_INCOMPLETE`), et plus rien dans la page ne pourrait le réparer. Seul le vidage est dangereux :
//  1. WebKit peut répondre « rien » à `getRegistration("/")` alors que le Worker contrôle la page (#558) :
//     l'inscription se cherche aussi par `ready`, borné, car il ne se règle jamais sans inscription ;
//  2. la désinscription vient AVANT le vidage, et sans `unregister() === true` rien n'est vidé ;
//  3. une autre fenêtre ouverte garde l'ancien Worker en vie, et Chromium le RÉINSCRIT tel quel, sans
//     réinstaller son cache, au rechargement de la page : le geste n'a pas lieu, et il le dit ;
//  4. si le nombre de fenêtres n'est pas connu, on désinscrit sans vider. Un cache orphelin n'est jamais servi,
//     et l'installation suivante le revérifie entrée par entrée ou le supprime.
//
// Coupé après la désinscription, le geste laisse donc des caches orphelins : l'ouverture suivante réinstalle.

import { PREFIXES_ANCIENS, PREFIXE_DE_CACHE, URL_DU_SW } from "./reserve-identite.mjs";
import { DELAIS_PAR_DEFAUT, apresUnDelai, interroger } from "./reserve-questions.mjs";

/** Une opération du navigateur, bornée : `undefined` si elle échoue ou ne répond pas. */
const borner = (operation, delaiMs) =>
  Promise.race([
    Promise.resolve()
      .then(operation)
      .catch(() => undefined),
    apresUnDelai(delaiMs, undefined),
  ]);

function estLInscriptionDeLaCoquille(inscription) {
  try {
    if (new URL(inscription.scope).pathname !== "/") return false;
    return [inscription.active, inscription.waiting, inscription.installing].some(
      (worker) => worker && new URL(worker.scriptURL).pathname === URL_DU_SW,
    );
  } catch {
    return false;
  }
}

/** L'inscription de la coquille, par `getRegistration("/")` puis par `ready` ; `null` si aucun ne la rend. */
async function trouverLInscription(conteneur, delaiMs) {
  for (const chemin of [() => conteneur.getRegistration("/"), () => conteneur.ready]) {
    const inscription = await borner(chemin, delaiMs);
    if (inscription && estLInscriptionDeLaCoquille(inscription)) return inscription;
  }
  return null;
}

/** Combien de fenêtres de l'origine sont ouvertes, selon le Service Worker ; `null` s'il ne le dit pas. */
async function compterLesFenetres(worker, delaiMs) {
  if (!worker) return null;
  return (await interroger(worker, "clients", delaiMs))?.fenetres ?? null;
}

async function viderLesCaches(caches, prefixes) {
  const supprimes = [];
  for (const nom of (await caches.keys().catch(() => [])) ?? []) {
    if (!prefixes.some((prefixe) => nom.startsWith(prefixe))) continue;
    if (await caches.delete(nom).catch(() => false)) supprimes.push(nom);
  }
  return supprimes;
}

/**
 * @param {{ conteneur: any, caches: { keys(): Promise<string[]>, delete(nom: string): Promise<boolean> },
 *           prefixesAnciens?: readonly string[], delaiMs?: number }} o
 * @returns {Promise<{ desinscrite: boolean, caches: string[], motif: null | "autres-fenetres" | "impossible" }>}
 *   `motif` : pourquoi RIEN n'a été retiré ; `null` quand l'inscription est partie. Ne rejette jamais.
 */
export async function retirerLaCopie({
  conteneur,
  caches,
  prefixesAnciens = PREFIXES_ANCIENS,
  delaiMs = DELAIS_PAR_DEFAUT.delaiReponseMs,
}) {
  const rien = (motif) => ({ desinscrite: false, caches: [], motif });
  const inscription = await trouverLInscription(conteneur, delaiMs);
  if (inscription === null) return rien("impossible");
  // Lu AVANT la désinscription, qui peut vider `inscription.active`.
  const worker = inscription.active ?? conteneur.controller;
  if ((await compterLesFenetres(worker, delaiMs)) > 1) return rien("autres-fenetres");
  const partie = await borner(() => inscription.unregister(), delaiMs);
  if (partie !== true) return rien("impossible");
  // Recompté APRÈS : une fenêtre a pu s'ouvrir entre le premier compte et la désinscription.
  const seule = (await compterLesFenetres(worker, delaiMs)) === 1;
  const supprimes = seule
    ? await viderLesCaches(caches, [PREFIXE_DE_CACHE, ...prefixesAnciens])
    : [];
  return { desinscrite: true, caches: supprimes, motif: null };
}

/**
 * Ce que fait le bouton : retirer, puis recharger ; si rien n'a pu être retiré, rester là et le dire.
 * Rend `true` quand la copie est partie.
 */
export async function appliquerLeGesteDeRetrait({ recharger, dire, ...retrait }) {
  const { desinscrite, motif } = await retirerLaCopie(retrait);
  if (desinscrite) recharger();
  else dire(motif);
  return desinscrite;
}
