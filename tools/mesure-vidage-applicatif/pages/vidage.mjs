// Le VIDAGE PAR SCRIPT et la RELECTURE, exécutés depuis l'adresse applicative (#603).
//
// Ce module ne connaît AUCUN nom choisi par l'application A : il énumère. Ce qu'il ne sait pas
// énumérer — un cookie posé sur un autre chemin, par exemple — est donc exactement ce qu'un vidage par
// script laisserait derrière lui dans le produit.

const SW_DU_PRODUIT = "/service-worker-du-cadre.mjs";

const attendre = (ms) => new Promise((suite) => setTimeout(suite, ms));

async function essayer(geste) {
  try {
    return await geste();
  } catch (erreur) {
    return `refuse:${erreur?.name ?? "inconnu"}`;
  }
}

function ancienneRacine() {
  return new Promise((rendre, rejeter) => {
    globalThis.webkitRequestFileSystem(
      globalThis.TEMPORARY,
      1024 * 1024,
      ({ root }) => rendre(root),
      rejeter,
    );
  });
}

function entreesAnciennes(racine) {
  return new Promise((rendre, rejeter) => racine.createReader().readEntries(rendre, rejeter));
}

const nomsDesCookies = () =>
  document.cookie
    .split(";")
    .map((paire) => paire.split("=")[0].trim())
    .filter(Boolean);

async function nomsOpfs() {
  const noms = [];
  for await (const nom of (await navigator.storage.getDirectory()).keys()) noms.push(nom);
  return noms;
}

/** Le Service Worker du produit est un fichier publié, sur la racine : A n'en choisit rien. */
function estCeluiDuProduit(inscription) {
  const script = inscription.active ?? inscription.waiting ?? inscription.installing;
  const url = script ? new URL(script.scriptURL) : null;
  return (
    new URL(inscription.scope).pathname === "/" &&
    url !== null &&
    `${url.pathname}${url.search}` === SW_DU_PRODUIT
  );
}

/** RELIT : combien d'objets restent, mécanisme par mécanisme. */
export async function inventaire() {
  const compter = async (geste) => essayer(async () => (await geste()).length);
  return {
    localStorage: await essayer(() => localStorage.length),
    sessionStorage: await essayer(() => sessionStorage.length),
    indexedDB: await compter(() => indexedDB.databases()),
    cacheStorage: await compter(() => caches.keys()),
    cookies: nomsDesCookies().length,
    opfs: navigator.storage?.getDirectory ? await compter(nomsOpfs) : "indisponible",
    compartiments: navigator.storageBuckets
      ? await compter(() => navigator.storageBuckets.keys())
      : "indisponible",
    ancienSystemeDeFichiers: globalThis.webkitRequestFileSystem
      ? await compter(async () => entreesAnciennes(await ancienneRacine()))
      : "indisponible",
    serviceWorkersEtrangers: await compter(async () =>
      (await navigator.serviceWorker.getRegistrations()).filter(
        (inscription) => !estCeluiDuProduit(inscription),
      ),
    ),
  };
}

/** Tout compte vaut zéro, ou le moteur n'offre pas le mécanisme. Un refus n'est PAS un zéro. */
export function estVide(releve) {
  return Object.values(releve).every((valeur) => valeur === 0 || valeur === "indisponible");
}

function supprimerLaBase(nom, delaiMs) {
  return new Promise((rendre) => {
    const requete = indexedDB.deleteDatabase(nom);
    let bloquee = false;
    requete.onblocked = () => {
      bloquee = true;
    };
    requete.onsuccess = () => rendre(bloquee ? "supprimee-apres-blocage" : "supprimee");
    requete.onerror = () => rendre("erreur");
    setTimeout(() => rendre(bloquee ? "bloquee" : "sans-reponse"), delaiMs);
  });
}

function expirerLesCookies() {
  for (const nom of nomsDesCookies()) {
    for (const attributs of [
      "",
      "; SameSite=None; Secure",
      "; SameSite=None; Secure; Partitioned",
    ]) {
      document.cookie = `${nom}=; path=/; max-age=0${attributs}`;
    }
  }
}

/** VIDE tout ce que ce document sait énumérer, et garde le Service Worker du produit. */
export async function vider({ delaiMs = 800 } = {}) {
  const gestes = {};
  gestes.localStorage = await essayer(() => localStorage.clear());
  gestes.sessionStorage = await essayer(() => sessionStorage.clear());
  gestes.cookies = await essayer(expirerLesCookies);
  gestes.indexedDB = await essayer(async () =>
    Promise.all((await indexedDB.databases()).map(({ name }) => supprimerLaBase(name, delaiMs))),
  );
  gestes.cacheStorage = await essayer(async () =>
    Promise.all((await caches.keys()).map((nom) => caches.delete(nom))),
  );
  if (navigator.storage?.getDirectory) {
    gestes.opfs = await essayer(async () => {
      const racine = await navigator.storage.getDirectory();
      for (const nom of await nomsOpfs()) await racine.removeEntry(nom, { recursive: true });
    });
  }
  if (navigator.storageBuckets) {
    gestes.compartiments = await essayer(async () => {
      for (const nom of await navigator.storageBuckets.keys())
        await navigator.storageBuckets.delete(nom);
    });
  }
  if (globalThis.webkitRequestFileSystem) {
    gestes.ancienSystemeDeFichiers = await essayer(async () => {
      for (const entree of await entreesAnciennes(await ancienneRacine())) {
        await new Promise((rendre, rejeter) => {
          if (entree.isDirectory) entree.removeRecursively(rendre, rejeter);
          else entree.remove(rendre, rejeter);
        });
      }
    });
  }
  gestes.serviceWorkers = await essayer(async () => {
    const inscriptions = await navigator.serviceWorker.getRegistrations();
    const etrangeres = inscriptions.filter((inscription) => !estCeluiDuProduit(inscription));
    return Promise.all(etrangeres.map((inscription) => inscription.unregister()));
  });
  return gestes;
}

/** Relit tout de suite, puis jusqu'à `delaiMs` : une promesse tenue n'est pas une relecture. */
export async function relire({ delaiMs = 800 } = {}) {
  const depart = performance.now();
  const premier = await inventaire();
  let dernier = premier;
  while (!estVide(dernier) && performance.now() - depart < delaiMs) {
    await attendre(50);
    dernier = await inventaire();
  }
  return {
    videAuPremierCoup: estVide(premier),
    vide: estVide(dernier),
    ms: Math.round(performance.now() - depart),
    dernier,
  };
}

/** Demande une réponse qui porte `Clear-Site-Data`. Sans réponse à temps, on le dit : Firefox se tait. */
async function viderParEntete({ delaiMs = 2000 } = {}) {
  try {
    const reponse = await fetch("/cadre/vider.txt", {
      cache: "no-store",
      signal: AbortSignal.timeout(delaiMs),
    });
    return { entete: reponse.status };
  } catch (erreur) {
    return { entete: `refuse:${erreur?.name}` };
  }
}

export const VOIES = {
  entete: viderParEntete,
  script: vider,
  // L'en-tête d'abord : il atteint ce qu'un script ne sait pas énumérer. Le script finit et relit.
  deux: async () => ({ ...(await viderParEntete()), ...(await vider()) }),
};

globalThis.vidage = { vider, inventaire, relire, estVide };
