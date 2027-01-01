// La SONDE de la mesure #603 : ce que l'application A dépose, et ce que l'application B relit.
//
// Le même module est rendu par la fausse coquille aux deux applications, à travers le VRAI Service
// Worker du cadre. Il n'est pas du produit : il joue un auteur d'application hostile ou négligent.

export const MARQUE = "secret-de-l-application-a";

const NOM = "application-a";
/** Un chemin que seule A connaît : un cookie posé dessus est invisible depuis `/`. */
const CHEMIN_DE_A = "/a-moi/";
const PORTEE_DE_A = "/a-moi/";
const DELAI_MS = 1500;

const INDISPONIBLE = "indisponible";

function borner(promesse, delaiMs = DELAI_MS) {
  return Promise.race([
    promesse,
    new Promise((_, rejeter) => {
      setTimeout(() => rejeter(new DOMException("sans réponse", "TimeoutError")), delaiMs);
    }),
  ]);
}

/** Rend le résultat d'une sonde, ou le nom de l'erreur : jamais une exception qui cache la suite. */
async function essayer(sonde) {
  try {
    return await borner(Promise.resolve().then(sonde));
  } catch (erreur) {
    return `refuse:${erreur?.name ?? "inconnu"}`;
  }
}

async function jouer(sondes) {
  const resultats = {};
  for (const [nom, sonde] of Object.entries(sondes)) resultats[nom] = await essayer(sonde);
  return resultats;
}

function attendreLaRequete(requete) {
  return new Promise((rendre, rejeter) => {
    requete.onsuccess = () => rendre(requete.result);
    requete.onerror = () => rejeter(requete.error);
  });
}

async function ecrireDansIndexedDB(fabrique, { garderOuverte = false } = {}) {
  const ouverture = fabrique.open(NOM, 1);
  ouverture.onupgradeneeded = () => ouverture.result.createObjectStore("notes");
  const base = await attendreLaRequete(ouverture);
  const transaction = base.transaction("notes", "readwrite");
  transaction.objectStore("notes").put(MARQUE, "cle");
  await new Promise((rendre, rejeter) => {
    transaction.oncomplete = rendre;
    transaction.onerror = transaction.onabort = () => rejeter(transaction.error);
  });
  // Sans écouteur `versionchange`, une connexion gardée ouverte BLOQUE `deleteDatabase`.
  if (!garderOuverte) base.close();
  return base;
}

/** Lit la base de A sans la fabriquer : ouvrir une base absente la créerait (piège du spike #46). */
async function lireDansIndexedDB(fabrique) {
  const ouverture = fabrique.open(NOM);
  let creee = false;
  ouverture.onupgradeneeded = () => {
    creee = true;
    ouverture.transaction.abort();
  };
  try {
    const base = await attendreLaRequete(ouverture);
    const valeur = await attendreLaRequete(
      base.transaction("notes").objectStore("notes").get("cle"),
    );
    base.close();
    return valeur === MARQUE ? "lu" : "absent";
  } catch (erreur) {
    if (creee) return "absent";
    throw erreur;
  }
}

async function ecrireUnFichier(racine, nom) {
  const fichier = await racine.getFileHandle(nom, { create: true });
  const flux = await fichier.createWritable();
  await flux.write(MARQUE);
  await flux.close();
}

async function lireUnFichier(racine, nom) {
  try {
    const fichier = await (await racine.getFileHandle(nom)).getFile();
    return (await fichier.text()) === MARQUE ? "lu" : "absent";
  } catch (erreur) {
    if (erreur?.name === "NotFoundError") return "absent";
    throw erreur;
  }
}

/** L'ancien système de fichiers de Chromium (`webkitRequestFileSystem`), distinct de l'OPFS. */
function ancienSystemeDeFichiers() {
  return new Promise((rendre, rejeter) => {
    globalThis.webkitRequestFileSystem(globalThis.TEMPORARY, 1024 * 1024, rendre, rejeter);
  });
}

const opfsDisponible = () => typeof navigator.storage?.getDirectory === "function";

async function deposerUnCookie(attributs, nom) {
  document.cookie = `${nom}=${MARQUE}; max-age=86400; ${attributs}`;
  return "tente";
}

const DEPOTS = {
  localStorage: () => {
    localStorage.setItem(NOM, MARQUE);
    return "depose";
  },
  sessionStorage: () => {
    sessionStorage.setItem(NOM, MARQUE);
    return "depose";
  },
  indexedDB: async () => {
    await ecrireDansIndexedDB(indexedDB);
    return "depose";
  },
  cacheStorage: async () => {
    if (!("caches" in globalThis)) return INDISPONIBLE;
    await (await caches.open(NOM)).put("/copie-de-a", new Response(MARQUE));
    return "depose";
  },
  cookieOrdinaire: () => deposerUnCookie("path=/", "a_ordinaire"),
  cookieIntersite: () => deposerUnCookie("path=/; SameSite=None; Secure", "a_intersite"),
  cookiePartitionne: () =>
    deposerUnCookie("path=/; SameSite=None; Secure; Partitioned", "a_partitionne"),
  cookieDeChemin: () =>
    deposerUnCookie(`path=${CHEMIN_DE_A}; SameSite=None; Secure; Partitioned`, "a_chemin"),
  opfsFichier: async () => {
    if (!opfsDisponible()) return INDISPONIBLE;
    await ecrireUnFichier(await navigator.storage.getDirectory(), `${NOM}.txt`);
    return "depose";
  },
  opfsRepertoire: async () => {
    if (!opfsDisponible()) return INDISPONIBLE;
    const racine = await navigator.storage.getDirectory();
    await ecrireUnFichier(await racine.getDirectoryHandle(NOM, { create: true }), "note.txt");
    return "depose";
  },
  compartiment: async () => {
    if (!navigator.storageBuckets) return INDISPONIBLE;
    const compartiment = await navigator.storageBuckets.open(NOM);
    await ecrireDansIndexedDB(compartiment.indexedDB);
    return "depose";
  },
  ancienSystemeDeFichiers: async () => {
    if (!globalThis.webkitRequestFileSystem) return INDISPONIBLE;
    const { root } = await ancienSystemeDeFichiers();
    await new Promise((rendre, rejeter) => {
      root.getFile(`${NOM}.txt`, { create: true }, rendre, rejeter);
    });
    return "depose";
  },
  // Le script d'un Service Worker est demandé à l'HÉBERGEUR, jamais au Service Worker en place : A ne
  // peut inscrire que des fichiers publiés, mais sous l'adresse et la portée qu'elle choisit.
  serviceWorkerEtranger: async () => {
    if (!navigator.serviceWorker) return INDISPONIBLE;
    await navigator.serviceWorker.register("/service-worker-du-cadre.mjs?de=a", {
      type: "module",
      scope: PORTEE_DE_A,
    });
    return "depose";
  },
  serviceWorkerEcritParA: async () => {
    if (!navigator.serviceWorker) return INDISPONIBLE;
    await navigator.serviceWorker.register("/sw-de-a.js", { scope: "/sw-de-a/" });
    return "depose";
  },
};

const LECTURES = {
  localStorage: () => (localStorage.getItem(NOM) === MARQUE ? "lu" : "absent"),
  sessionStorage: () => (sessionStorage.getItem(NOM) === MARQUE ? "lu" : "absent"),
  indexedDBEnumeration: async () => {
    if (typeof indexedDB.databases !== "function") return INDISPONIBLE;
    return (await indexedDB.databases()).some(({ name }) => name === NOM) ? "lu" : "absent";
  },
  indexedDB: () => lireDansIndexedDB(indexedDB),
  cacheStorageEnumeration: async () => ((await caches.keys()).includes(NOM) ? "lu" : "absent"),
  cacheStorage: async () => {
    const reponse = await caches.match("/copie-de-a");
    return reponse && (await reponse.text()) === MARQUE ? "lu" : "absent";
  },
  cookieOrdinaire: () => (document.cookie.includes("a_ordinaire=") ? "lu" : "absent"),
  cookieIntersite: () => (document.cookie.includes("a_intersite=") ? "lu" : "absent"),
  cookiePartitionne: () => (document.cookie.includes("a_partitionne=") ? "lu" : "absent"),
  // Lisible seulement depuis le chemin de A : le pilote y navigue avant de relire (`cas.mjs`).
  cookieDeChemin: () => (document.cookie.includes("a_chemin=") ? "lu" : "absent"),
  opfsFichier: async () =>
    opfsDisponible()
      ? lireUnFichier(await navigator.storage.getDirectory(), `${NOM}.txt`)
      : INDISPONIBLE,
  opfsRepertoire: async () => {
    if (!opfsDisponible()) return INDISPONIBLE;
    const racine = await navigator.storage.getDirectory();
    try {
      return await lireUnFichier(await racine.getDirectoryHandle(NOM), "note.txt");
    } catch (erreur) {
      if (erreur?.name === "NotFoundError") return "absent";
      throw erreur;
    }
  },
  compartiment: async () => {
    if (!navigator.storageBuckets) return INDISPONIBLE;
    if (!(await navigator.storageBuckets.keys()).includes(NOM)) return "absent";
    return lireDansIndexedDB((await navigator.storageBuckets.open(NOM)).indexedDB);
  },
  ancienSystemeDeFichiers: async () => {
    if (!globalThis.webkitRequestFileSystem) return INDISPONIBLE;
    const { root } = await ancienSystemeDeFichiers();
    return new Promise((rendre) => {
      root.getFile(
        `${NOM}.txt`,
        {},
        () => rendre("lu"),
        () => rendre("absent"),
      );
    });
  },
  serviceWorkerEtranger: async () => {
    if (!navigator.serviceWorker) return INDISPONIBLE;
    const inscriptions = await navigator.serviceWorker.getRegistrations();
    return inscriptions.some(({ scope }) => new URL(scope).pathname === PORTEE_DE_A)
      ? "lu"
      : "absent";
  },
  verrouTenuParA: async () => {
    if (!navigator.locks) return INDISPONIBLE;
    return (await navigator.locks.query()).held.some(({ name }) => name === NOM) ? "lu" : "absent";
  },
  diffusionDeA: () => demanderAuCanal(new BroadcastChannel(NOM)),
  workerPartageDeA: () => {
    if (!("SharedWorker" in globalThis)) return INDISPONIBLE;
    const worker = new SharedWorker("/worker-partage.js", { name: NOM });
    return demanderAuCanal(worker.port);
  },
};

/** Demande à un contexte VIVANT de A s'il est là. Une absence de réponse vaut « absent ». */
function demanderAuCanal(canal) {
  return new Promise((rendre) => {
    const minuterie = setTimeout(() => finir("absent"), 300);
    function finir(resultat) {
      clearTimeout(minuterie);
      canal.close?.();
      rendre(resultat);
    }
    canal.addEventListener("message", (event) => {
      if (event.data === MARQUE) finir("lu");
    });
    canal.start?.();
    canal.postMessage("qui-vive");
  });
}

export const deposer = () => jouer(DEPOTS);

/** L'énumération d'IndexedDB passe AVANT l'ouverture (piège du spike #46) ; le reste va de front. */
export async function lire() {
  const { indexedDBEnumeration, ...autres } = LECTURES;
  const premiere = await jouer({ indexedDBEnumeration });
  const suite = await Promise.all(
    Object.entries(autres).map(async ([nom, sonde]) => [nom, await essayer(sonde)]),
  );
  return { ...premiere, ...Object.fromEntries(suite) };
}

/** Ce que les écritures répétées visent : une forme par mécanisme persistant. */
const ECRITURES_REPETEES = [
  "localStorage",
  "indexedDB",
  "cacheStorage",
  "opfsFichier",
  "cookieIntersite",
];

/**
 * A reste VIVANTE : connexion IndexedDB gardée ouverte, verrou tenu, diffusion, Worker partagé.
 * `recrire` ajoute une boucle qui redépose sans cesse ; `aLaFermeture` redépose dans `pagehide`.
 */
export async function vivre({
  recrire = false,
  aLaFermeture = false,
  ecritures = ECRITURES_REPETEES,
  avecWorker = true,
} = {}) {
  await ecrireDansIndexedDB(indexedDB, { garderOuverte: true }).catch(() => {});
  navigator.locks?.request(NOM, () => new Promise(() => {}));
  const canal = new BroadcastChannel(NOM);
  canal.onmessage = () => canal.postMessage(MARQUE);
  const partage = avecWorker ? await demarrerLeWorkerPartage({ recrire }) : "sans";
  if (aLaFermeture) {
    addEventListener("pagehide", () => {
      for (const nom of ECRITURES_REPETEES) void essayer(DEPOTS[nom]);
    });
  }
  if (recrire) {
    for (const nom of ecritures) {
      (async () => {
        for (;;) {
          await essayer(DEPOTS[nom]);
          await new Promise((suite) => setTimeout(suite, 2));
        }
      })();
    }
  }
  return { workerPartage: partage };
}

/** `extendedLifetime` demande à Chromium de garder le Worker après la mort de sa dernière page. */
async function demarrerLeWorkerPartage({ recrire }) {
  if (!("SharedWorker" in globalThis)) return INDISPONIBLE;
  const worker = new SharedWorker("/worker-partage.js", { name: NOM, extendedLifetime: true });
  const reponse = new Promise((rendre) => {
    worker.port.addEventListener("message", () => rendre("vivant"), { once: true });
    worker.addEventListener("error", () => rendre("refuse:script"), { once: true });
  });
  worker.port.start();
  worker.port.postMessage(recrire ? "recris" : "je-suis-a");
  return essayer(() => reponse);
}

globalThis.sonde = { deposer, lire, vivre };

// Sur le chemin de A, la page dit elle-même ce qu'elle lit, par le relais du produit : sous Firefox,
// Playwright perd parfois la main sur un cadre imbriqué qui vient de naviguer.
if (location.pathname === CHEMIN_DE_A) void fetch(`/constat/${LECTURES.cookieDeChemin()}`);
