// Coquille du banc : elle crée le Worker runtime, lui transmet une demande et rend son compte
// rendu. Elle n'a aucun accès à l'émulateur ni au backend.

import { HARNAIS_CLE_JETON } from "/src/vm/cle-de-volume.mjs";
import { chargerLeWorker } from "./chargement-du-worker.mjs";
import { messageDErreurDuWorker } from "./erreur-du-worker.mjs";

const etat = document.querySelector("#etat");
const rapport = document.querySelector("#rapport");

const enCours = new Map();
let compteur = 0;
/** L'erreur qui a tué le Worker après son chargement : toute demande ultérieure la reçoit. */
let mort = null;

etat.textContent = "Chargement du Worker runtime…";

// `?use-scheduling-api` n'est pas décoratif : v86 choisit sa boucle d'ordonnancement en inspectant
// `location.href`. Sans ce paramètre, il crée un Worker imbriqué depuis une URL `blob:`, que la CSP
// de la coquille (`worker-src 'self'`) refuse — l'émulateur ne bat alors jamais. Voir l'ADR 0003.
//
// Le chargement est CONSTATÉ avant d'annoncer « prêt » (#243, `chargement-du-worker.mjs`) : un
// graphe de modules que le moteur annule, ou un Worker muet au-delà du délai de la sonde, ne laisse
// plus une demande sans réponse.
const chargement = chargerLeWorker({
  nom: "runtime",
  // Dans la console de la page, donc dans la trace de TOUTE épreuve qui passe par ce banc.
  surRejeu: (motif, tentative) =>
    console.warn(`Chargement du Worker runtime manqué (tentative ${tentative}) : ${motif}`),
  creer: () =>
    new Worker("/vm/runtime-worker.mjs?use-scheduling-api", {
      type: "module",
      name: "vault-vm-runtime",
    }),
}).then((charge) => {
  charge.worker.addEventListener("message", (event) => {
    const { id, ok, report, error } = event.data ?? {};
    const attente = enCours.get(id);
    if (!attente) return;
    enCours.delete(id);
    if (ok) attente.resolve(report);
    else attente.reject(new Error(error?.message ?? "Échec du Worker runtime"));
  });
  charge.worker.addEventListener("error", (event) => {
    // Gardée, et pas seulement distribuée : sans demande en attente, l'erreur était perdue et la
    // demande suivante attendait un Worker mort jusqu'au délai de l'épreuve.
    mort = new Error(messageDErreurDuWorker("runtime", event));
    etat.textContent = `Échec : ${mort.message}`;
    for (const attente of enCours.values()) attente.reject(mort);
    enCours.clear();
  });
  return charge;
});

chargement.then(
  () => {
    etat.textContent = "Worker runtime prêt.";
  },
  (erreur) => {
    etat.textContent = `Échec : ${erreur.message}`;
  },
);

/**
 * Démarre un scénario de guest dans le Worker.
 * @param {{ scenario?: string, bridge?: boolean, volumeBytes?: number }} payload
 */
async function executer(payload = {}) {
  const { worker } = await chargement;
  if (mort) throw mort;
  compteur += 1;
  const id = compteur;
  etat.textContent = `Exécution du scénario « ${payload.scenario ?? "barrier"} »…`;
  return new Promise((resolve, reject) => {
    enCours.set(id, {
      resolve: (report) => {
        etat.textContent = "Terminé.";
        rapport.textContent = JSON.stringify(report, null, 2);
        resolve(report);
      },
      reject: (erreur) => {
        etat.textContent = `Échec : ${erreur.message}`;
        reject(erreur);
      },
    });
    worker.postMessage({
      id,
      type: "run",
      // Jeton du harnais : il n'ouvre que la clé de volume de TEST (ADR 0016, décision 6). Ce
      // fichier est un banc ; aucun chemin du produit ne le transmet.
      payload: { ...payload, jetonCle: HARNAIS_CLE_JETON },
    });
  });
}

/**
 * Ce que le chargement du Worker a coûté : le nombre de tentatives et le motif de chacune de celles
 * qui ont manqué. Les épreuves le consignent dans leur relevé — un rejeu se lit, il ne se devine pas.
 */
async function chargementDuWorker() {
  const { tentatives, echecs } = await chargement;
  return { tentatives, echecs };
}

/** Mémoire du tas JavaScript, quand le moteur l'expose (Chromium uniquement). */
function memoire() {
  const mesure = performance.memory;
  if (!mesure) return null;
  return {
    usedJSHeapSize: mesure.usedJSHeapSize,
    totalJSHeapSize: mesure.totalJSHeapSize,
    jsHeapSizeLimit: mesure.jsHeapSizeLimit,
  };
}

globalThis.bancVault = Object.freeze({ executer, memoire, chargementDuWorker });
