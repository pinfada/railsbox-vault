// VIDE le stockage de l'adresse applicative, puis le RELIT (#603, ADR 0069).
//
// La coquille encadre cette page avant de créer le cadre de l'application, le volume tenu. Deux voies, dans
// cet ordre, parce que chacune laisse quelque chose (docs/mesures/2027-01-01-vidage-stockage-applicatif.md) :
//
//  1. une réponse qui porte `Clear-Site-Data: "cookies"` : elle atteint ce qu'un script ne sait pas
//     énumérer, un cookie posé sur un chemin que seule l'application précédente connaît ;
//  2. un effacement par script, pour tout le reste.
//
// Une promesse tenue n'est pas une preuve : la page répond « vide » après une relecture, jamais avant.
// Aucun nom choisi par l'application n'est connu ici : tout est énuméré.

import {
  CHEMIN_DE_L_EFFACEMENT,
  DELAI_DE_L_EFFACEMENT_MS,
  DELAI_DE_RELECTURE_MS,
  MOTIF_EFFACEMENT_REFUSE,
  TYPES_DU_VIDAGE,
} from "/src/coquille/contrat-du-vidage.mjs";

const INTERVALLE_DE_RELECTURE_MS = 50;
/** Le début du nom des cookies que cette page pose, et que seule la réponse qui efface doit retirer. */
const TEMOIN = "vault-temoin-d-effacement";
/**
 * Les façons de poser un cookie dans un cadre : selon le moteur et ses réglages, certaines sont refusées. La
 * dernière est CLOISONNÉE, et la réponse ne l'efface pas partout (voir `effacerParEnTete`).
 */
const ATTRIBUTS_DE_COOKIE = Object.freeze([
  "",
  "; SameSite=None; Secure",
  "; SameSite=None; Secure; Partitioned",
]);

const nomsDesCookies = ({ document }) =>
  document.cookie
    .split(";")
    .map((paire) => paire.split("=")[0].trim())
    .filter(Boolean);

/** L'ancien système de fichiers de Chromium (`webkitRequestFileSystem`), rendu en promesses. */
function ancienSystemeDeFichiers(monde) {
  const racine = () =>
    new Promise((rendre, rejeter) => {
      monde.webkitRequestFileSystem(monde.TEMPORARY, 1, ({ root }) => rendre(root), rejeter);
    });
  const lister = async () => {
    const lecteur = (await racine()).createReader();
    const toutes = [];
    for (;;) {
      const lot = await new Promise((rendre, rejeter) => lecteur.readEntries(rendre, rejeter));
      if (lot.length === 0) return toutes;
      toutes.push(...lot);
    }
  };
  const retirer = (entree) =>
    new Promise((rendre, rejeter) => {
      if (entree.isDirectory) entree.removeRecursively(rendre, rejeter);
      else entree.remove(rendre, rejeter);
    });
  return { lister, retirer };
}

/** `false` si une connexion encore ouverte retient la base : la relecture la reverra. */
function supprimerLaBase(indexedDB, nom) {
  return new Promise((rendre) => {
    const requete = indexedDB.deleteDatabase(nom);
    requete.onsuccess = () => rendre(true);
    requete.onerror = () => rendre(false);
    requete.onblocked = () => rendre(false);
  });
}

async function cles(iterable) {
  const noms = [];
  for await (const nom of iterable) noms.push(nom);
  return noms;
}

/**
 * Les MÉCANISMES, un par ligne : ce qu'il reste, et comment le retirer. Un mécanisme que le moteur n'offre
 * pas est absent de la liste ; tout autre échec de lecture est une présence possible, jamais un zéro.
 */
function mecanismes(monde) {
  const { document, navigator, indexedDB, caches } = monde;
  const racineOpfs = () => navigator.storage.getDirectory();
  const liste = [];
  for (const nom of ["localStorage", "sessionStorage"]) {
    // Par `length`, et non par les noms : une clé nommée `getItem` n'apparaît pas dans `Object.keys`.
    const lister = () => ({ length: monde[nom].length });
    liste.push({ nom, lister, vider: () => monde[nom].clear() });
  }
  liste.push(
    {
      nom: "cookies",
      lister: () => nomsDesCookies(monde),
      vider: (noms) => {
        for (const nom of noms) {
          for (const attributs of ATTRIBUTS_DE_COOKIE) {
            document.cookie = `${nom}=; path=/; max-age=0${attributs}`;
          }
        }
      },
    },
    {
      nom: "indexedDB",
      lister: async () => (await indexedDB.databases()).map(({ name }) => name),
      vider: (noms) => Promise.all(noms.map((nom) => supprimerLaBase(indexedDB, nom))),
    },
    {
      nom: "cacheStorage",
      lister: () => caches.keys(),
      vider: (noms) => Promise.all(noms.map((nom) => caches.delete(nom))),
    },
    {
      nom: "serviceWorkers",
      lister: () => navigator.serviceWorker.getRegistrations(),
      vider: (inscriptions) => Promise.all(inscriptions.map((une) => une.unregister())),
    },
  );
  if (navigator.storage?.getDirectory) {
    liste.push({
      nom: "opfs",
      lister: async () => cles((await racineOpfs()).keys()),
      vider: async (noms) => {
        const racine = await racineOpfs();
        await Promise.all(noms.map((nom) => racine.removeEntry(nom, { recursive: true })));
      },
    });
  }
  if (navigator.storageBuckets) {
    liste.push({
      nom: "compartiments",
      lister: () => navigator.storageBuckets.keys(),
      vider: (noms) => Promise.all(noms.map((nom) => navigator.storageBuckets.delete(nom))),
    });
  }
  if (monde.webkitRequestFileSystem) {
    const ancien = ancienSystemeDeFichiers(monde);
    liste.push({
      nom: "ancienSystemeDeFichiers",
      lister: ancien.lister,
      vider: (entrees) => Promise.all(entrees.map(ancien.retirer)),
    });
  }
  return liste;
}

/** Les mécanismes qui portent encore quelque chose, ou qui n'ont pas pu être lus. */
async function relire(liste) {
  const restes = await Promise.all(
    liste.map(async ({ nom, lister }) => {
      try {
        return (await lister()).length === 0 ? null : nom;
      } catch {
        return nom;
      }
    }),
  );
  return restes.filter((nom) => nom !== null);
}

/** Relit jusqu'à `vrai`, ou jusqu'au bout du délai : un effacement s'achève parfois après sa réponse. */
async function attendreQue(vrai, delaiMs) {
  const fin = performance.now() + delaiMs;
  while (!(await vrai())) {
    if (performance.now() >= fin) return false;
    await new Promise((suite) => setTimeout(suite, INTERVALLE_DE_RELECTURE_MS));
  }
  return true;
}

/**
 * Demande la réponse qui efface, et PROUVE qu'elle a effacé. Chromium retire l'en-tête de ce qu'un script
 * peut lire : un hébergeur qui l'aurait perdu en route ne se verrait pas. Des cookies TÉMOINS posés juste
 * avant doivent donc avoir disparu, avant tout effacement par script.
 *
 * Le témoin CLOISONNÉ (`Partitioned`) peut rester : quand la personne a relâché la protection des cookies de
 * Firefox, la réponse y efface tous les autres, et pas celui-là (mesuré). Exiger sa disparition y rendait
 * toute création impossible. Il ne suffit pourtant jamais : un autre témoin doit avoir disparu. Le script
 * l'efface ensuite ; un cookie cloisonné posé sur un chemin inconnu y survit (ADR 0069, limites).
 *
 * Aucun n'a pu être posé : ce navigateur refuse tout cookie dans ce cadre. Rien n'est alors prouvé de
 * l'en-tête, mais l'application, dans le même cadre, ne peut ni poser ni lire un cookie (ADR 0069, limites).
 */
async function effacerParEnTete(monde, delaiMs) {
  try {
    for (const [rang, attributs] of ATTRIBUTS_DE_COOKIE.entries()) {
      monde.document.cookie = `${TEMOIN}-${rang}=1; path=/; max-age=60${attributs}`;
    }
    const temoins = () => nomsDesCookies(monde).filter((nom) => nom.startsWith(TEMOIN));
    const poses = temoins().length;
    const cloisonne = `${TEMOIN}-${ATTRIBUTS_DE_COOKIE.length - 1}`;
    const reponse = await monde.fetch(CHEMIN_DE_L_EFFACEMENT, {
      cache: "no-store",
      signal: AbortSignal.timeout(delaiMs),
    });
    if (!reponse.ok) return false;
    return await attendreQue(() => {
      const restes = temoins();
      if (restes.length === 0) return true;
      return restes.length < poses && restes.every((nom) => nom === cloisonne);
    }, delaiMs);
  } catch {
    return false;
  }
}

/**
 * @param {typeof globalThis} monde
 * @returns {Promise<{ vide: boolean, motif?: string, reste?: string[] }>}
 */
export async function viderPuisRelire(
  monde,
  {
    delaiDeLEffacementMs = DELAI_DE_L_EFFACEMENT_MS,
    delaiDeRelectureMs = DELAI_DE_RELECTURE_MS,
  } = {},
) {
  if (!(await effacerParEnTete(monde, delaiDeLEffacementMs)))
    return { vide: false, motif: MOTIF_EFFACEMENT_REFUSE };
  const liste = mecanismes(monde);
  await Promise.all(
    liste.map(async ({ lister, vider }) => {
      try {
        await vider(await lister());
      } catch {
        // La relecture juge : un mécanisme qui a refusé y réapparaît.
      }
    }),
  );
  let reste = [];
  await attendreQue(async () => {
    reste = await relire(liste);
    return reste.length === 0;
  }, delaiDeRelectureMs);
  return reste.length === 0 ? { vide: true } : { vide: false, motif: "reste", reste };
}

/** La demande ne vient que du document qui encadre : la coquille, seule admise par `frame-ancestors`. */
export function ecouterLaCoquille(fenetre, vider = viderPuisRelire) {
  fenetre.addEventListener("message", async ({ data, source, ports }) => {
    if (source !== fenetre.parent || source === fenetre) return;
    if (data?.type !== TYPES_DU_VIDAGE.demande || ports.length !== 1) return;
    ports[0].postMessage({ type: TYPES_DU_VIDAGE.rendu, ...(await vider(fenetre)) });
  });
}

if (globalThis.window !== undefined) ecouterLaCoquille(globalThis.window);
