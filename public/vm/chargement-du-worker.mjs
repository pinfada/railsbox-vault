// Le CHARGEMENT d'un Worker de banc, constaté avant qu'on lui confie un scénario (#243).
//
// Ce que ce module ferme. Le banc écrivait « Worker runtime prêt. » dès `new Worker(...)`, sans
// attendre que le graphe de modules du Worker soit chargé. Or Chromium annule les requêtes en vol
// quand il constate un changement de réseau (`net::ERR_NETWORK_CHANGED`), et il le constate parfois
// dans la demi-seconde qui suit son lancement : relevé dans les traces des nocturnes des 17, 22 et
// 26/12/2026, toutes sur la PREMIÈRE épreuve de la suite. Un module annulé fait échouer le graphe
// entier ; le Worker reçoit alors un événement `error` SANS message. Selon que cet événement
// arrivait avant ou après la demande du scénario, le banc l'avalait (aucune demande en attente :
// la suivante restait sans réponse jusqu'au délai de 300 s) ou le publiait comme une « mort du
// Worker ». Deux symptômes, une cause, et aucune des deux sorties ne la nommait.
//
// La preuve du chargement est une RÉPONSE du Worker à une sonde, pas un message qu'il enverrait de
// lui-même : les autres pages qui chargent `runtime-worker.mjs` lisent le premier message reçu, et
// un message non sollicité les tromperait. La sonde est le message `controler`, que le Worker
// runtime sait déjà traiter sans démarrer d'émulateur.
//
// Ce qui est rejoué et ce qui ne l'est pas. Seul un événement `error` SANS message, reçu AVANT la
// réponse à la sonde, est tenu pour un chargement manqué et rejoué, un nombre borné de fois. Une
// exception à l'évaluation d'un module porte un message : elle est déterministe, elle n'est pas
// rejouée. Chaque tentative manquée est consignée et rendue : un rejeu n'est jamais silencieux.
//
// Module SANS DOM : `tests/unit/chargement-du-worker.test.mjs` l'exécute sous Node.

import { messageDErreurDuWorker } from "./erreur-du-worker.mjs";

/** Tentatives de chargement, la première comprise. */
export const TENTATIVES_DE_CHARGEMENT = 3;

/** Identifiant de la sonde : aucune demande de scénario ne le porte (elles comptent à partir de 1). */
export const SONDE_DE_CHARGEMENT = "chargement";

/**
 * Une tentative : rend `{ charge: true }` quand le Worker répond à la sonde, `{ charge: false,
 * motif }` quand son graphe de modules n'a pas chargé. Rejette sur une erreur qui porte un message.
 */
function tenter(worker, nom, typeDeSonde) {
  return new Promise((resolve, reject) => {
    const cloturer = (issue) => {
      worker.removeEventListener("message", surMessage);
      worker.removeEventListener("error", surErreur);
      issue();
    };
    const surMessage = (event) => {
      if (event.data?.id !== SONDE_DE_CHARGEMENT) return;
      cloturer(() => resolve({ charge: true }));
    };
    const surErreur = (event) => {
      const motif = messageDErreurDuWorker(nom, event);
      const sansMessage = typeof event?.message !== "string" || event.message.trim() === "";
      cloturer(() => (sansMessage ? resolve({ charge: false, motif }) : reject(new Error(motif))));
    };
    worker.addEventListener("message", surMessage);
    worker.addEventListener("error", surErreur);
    worker.postMessage({ id: SONDE_DE_CHARGEMENT, type: typeDeSonde });
  });
}

/**
 * Crée le Worker et attend qu'il ait répondu à la sonde ; rejoue un chargement manqué.
 *
 * @param {{ creer: () => Worker, nom: string, typeDeSonde?: string, tentatives?: number }} options
 * @returns {Promise<{ worker: Worker, tentatives: number, echecs: string[] }>} `echecs` : le motif de
 *   chaque tentative manquée, dans l'ordre. Vide quand le premier chargement a réussi.
 */
export async function chargerLeWorker({
  creer,
  nom,
  typeDeSonde = "controler",
  tentatives = TENTATIVES_DE_CHARGEMENT,
}) {
  const echecs = [];
  for (let tentative = 1; tentative <= tentatives; tentative += 1) {
    const worker = creer();
    let issue;
    try {
      issue = await tenter(worker, nom, typeDeSonde);
    } catch (erreur) {
      worker.terminate();
      throw erreur;
    }
    if (issue.charge) return { worker, tentatives: tentative, echecs };
    worker.terminate();
    echecs.push(issue.motif);
  }
  throw new Error(
    `Chargement du Worker ${nom} manqué ${tentatives} fois de suite : le moteur a refusé ou annulé` +
      ` une requête de son graphe de modules (réseau ?). Dernier motif : ${echecs.at(-1)}`,
  );
}
