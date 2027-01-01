/**
 * La PAGE DE VIDAGE et la coquille qui l'encadre (#603, ADR 0069), dans un monde feint. L'effacement réel
 * est éprouvé dans les trois moteurs par `tests/browser/coquille-stockage-applicatif.spec.mjs` ; ici, ce qui
 * doit faire répondre « non vide ».
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Les adresses absolues du navigateur, ramenées au dépôt.
const RACINE = new URL("../../", import.meta.url);
registerHooks({
  resolve: (cible, contexte, suite) =>
    suite(cible.startsWith("/src/") ? new URL(cible.slice(1), RACINE).href : cible, contexte),
});

const { ecouterLaCoquille, viderPuisRelire } = await import("../../public/cadre/vidage.mjs");
const { viderLAdresseApplicative } = await import("../../public/coquille/vidage-applicatif.mjs");
const { TYPES_DU_VIDAGE } = await import("../../src/coquille/contrat-du-vidage.mjs");

/** Les cookies d'un cadre : `admet` dit lesquels ce navigateur accepte d'y poser. */
function cookiesFeints(admet) {
  const poses = new Map();
  const cloisonnes = new Set();
  return {
    vider: () => poses.clear(),
    viderLePremier: () => poses.delete([...poses.keys()][0]),
    viderSaufCloisonnes() {
      for (const nom of poses.keys()) if (!cloisonnes.has(nom)) poses.delete(nom);
    },
    document: {
      get cookie() {
        return [...poses].map(([nom, valeur]) => `${nom}=${valeur}`).join("; ");
      },
      set cookie(texte) {
        const [paire, ...attributs] = texte.split("; ");
        const [nom, valeur] = paire.split("=");
        if (attributs.includes("max-age=0")) poses.delete(nom);
        else if (admet(attributs)) {
          poses.set(nom, valeur);
          if (attributs.includes("Partitioned")) cloisonnes.add(nom);
        }
      },
    },
  };
}

/** Un navigateur feint : `localStorage`, un cache et une base, et une réponse qui efface les cookies. */
function monde({
  effacement = "efface",
  retenu = false,
  illisible = false,
  admet = () => true,
} = {}) {
  const cookies = cookiesFeints(admet);
  const caches = new Set(["pages"]);
  const bases = new Set(["brouillons"]);
  const textes = (depart) => {
    const valeurs = new Map(Object.entries(depart));
    return {
      get length() {
        return valeurs.size;
      },
      clear: () => valeurs.clear(),
    };
  };
  return {
    document: cookies.document,
    localStorage: textes({ getItem: "secret" }),
    sessionStorage: textes({}),
    fetch: async () => {
      if (effacement === "injoignable") throw new TypeError("réseau");
      if (effacement === "efface") cookies.vider();
      if (effacement === "sauf-cloisonnes") cookies.viderSaufCloisonnes();
      if (effacement === "un-seul") cookies.viderLePremier();
      // L'hébergeur a perdu la directive `"cookies"` et gardé les deux autres.
      if (effacement === "sans-cookies") for (const reste of [caches, bases]) reste.clear();
      return { ok: effacement !== "refuse" };
    },
    caches: {
      keys: async () => {
        if (illisible) throw new Error("UnknownError");
        return [...caches];
      },
      delete: async (nom) => caches.delete(nom),
    },
    indexedDB: {
      databases: async () => [...bases].map((name) => ({ name })),
      deleteDatabase: (nom) => {
        const requete = {};
        queueMicrotask(() => {
          if (retenu) return requete.onblocked();
          bases.delete(nom);
          return requete.onsuccess();
        });
        return requete;
      },
    },
    navigator: { serviceWorker: { getRegistrations: async () => [] } },
  };
}

const VITE = { delaiDeRelectureMs: 60, delaiDeLEffacementMs: 60 };

test("tout est effacé, puis relu : « vide »", async () => {
  const navigateur = monde();
  assert.deepEqual(await viderPuisRelire(navigateur, VITE), { vide: true });
  assert.equal(navigateur.localStorage.length, 0);
});

test("la réponse qui efface est REFUSÉE, injoignable, ou arrive sans son en-tête : « non »", async () => {
  // « muette » : l'hébergeur répond 200 et a perdu `Clear-Site-Data`. Chromium ne le montre pas à un
  // script : seul le témoin, toujours là, le dit.
  for (const effacement of ["refuse", "injoignable", "muette", "sans-cookies", "un-seul"]) {
    assert.deepEqual(
      await viderPuisRelire(monde({ effacement }), VITE),
      { vide: false, motif: "effacement-refuse" },
      effacement,
    );
  }
});

test("un seul cookie témoin admis suffit à voir l'en-tête manquer ; aucun admis, le script juge seul", async () => {
  const cloisonne = (attributs) => attributs.includes("Partitioned");
  assert.deepEqual(await viderPuisRelire(monde({ effacement: "muette", admet: cloisonne }), VITE), {
    vide: false,
    motif: "effacement-refuse",
  });
  // Un cadre qui n'admet aucun cookie n'en laisse ni poser ni lire à l'application : rien n'est à prouver.
  const sansCookie = { effacement: "muette", admet: () => false };
  assert.deepEqual(await viderPuisRelire(monde(sansCookie), VITE), { vide: true });
});

test("le seul témoin CLOISONNÉ peut rester, si un autre a disparu : le script l'efface ensuite", async () => {
  // Firefox, protection des cookies relâchée (`cookieBehavior` 0 ou 4) : créer un coffre y était impossible.
  const navigateur = monde({ effacement: "sauf-cloisonnes" });
  assert.deepEqual(await viderPuisRelire(navigateur, VITE), { vide: true });
  assert.equal(navigateur.document.cookie, "");
  // Seul posé et toujours là, il ne prouve rien : c'est un en-tête qui manque.
  const seul = (attributs) => attributs.includes("Partitioned");
  assert.deepEqual(
    await viderPuisRelire(monde({ effacement: "sauf-cloisonnes", admet: seul }), VITE),
    { vide: false, motif: "effacement-refuse" },
  );
});

test("une base RETENUE par une connexion ouverte est nommée : la promesse ne suffit pas", async () => {
  assert.deepEqual(await viderPuisRelire(monde({ retenu: true }), VITE), {
    vide: false,
    motif: "reste",
    reste: ["indexedDB"],
  });
});

test("un mécanisme ILLISIBLE est une présence possible, jamais un zéro", async () => {
  const rendu = await viderPuisRelire(monde({ illisible: true }), VITE);
  assert.deepEqual(rendu, { vide: false, motif: "reste", reste: ["cacheStorage"] });
});

test("la page n'obéit qu'au document qui l'ENCADRE, sur un port, et pour la bonne demande", async () => {
  const fenetre = new EventTarget();
  fenetre.parent = { nom: "coquille" };
  let vidages = 0;
  ecouterLaCoquille(fenetre, async () => {
    vidages += 1;
    return { vide: true };
  });
  const recus = [];
  const port = { postMessage: (message) => recus.push(message) };
  const envoyer = async (corps) => {
    const message = {
      data: { type: TYPES_DU_VIDAGE.demande },
      source: fenetre.parent,
      ports: [port],
      ...corps,
    };
    fenetre.dispatchEvent(Object.assign(new Event("message"), message));
    await new Promise((suite) => setImmediate(suite));
  };
  await envoyer({ source: { nom: "autre" } });
  await envoyer({ source: null });
  await envoyer({ data: { type: "autre" } });
  await envoyer({ data: null });
  await envoyer({ ports: [] });
  assert.equal(vidages, 0);
  await envoyer({});
  assert.deepEqual(recus, [{ type: TYPES_DU_VIDAGE.rendu, vide: true }]);
  // Ouverte à la main, la page est son propre parent : elle ne vide rien.
  fenetre.parent = fenetre;
  await envoyer({ source: fenetre });
  assert.equal(vidages, 1);
});

/** Un document feint : le cadre « charge » dès qu'il est posé, et `repondre` joue la page. */
function documentFeint(repondre) {
  const cadre = Object.assign(new EventTarget(), {
    attributs: {},
    retire: false,
    setAttribute: (nom, valeur) => (cadre.attributs[nom] = valeur),
    remove: () => (cadre.retire = true),
    contentWindow: { postMessage: (message, origine, [port]) => repondre(port, origine, message) },
  });
  return {
    cadre,
    document: { createElement: () => cadre },
    emplacement: { append: () => queueMicrotask(() => cadre.dispatchEvent(new Event("load"))) },
  };
}

const ORIGINE = "https://app.exemple";
const NEE = async () => true;

test("la coquille encadre la page, lui parle à SA seule origine, puis retire le cadre", async () => {
  let origineVisee = null;
  const feint = documentFeint((port, origine) => {
    origineVisee = origine;
    port.postMessage({ type: "bruit", vide: false });
    port.postMessage({ type: TYPES_DU_VIDAGE.rendu, vide: true });
  });
  const rendu = await viderLAdresseApplicative({
    origineApplicative: ORIGINE,
    naitre: NEE,
    ...feint,
  });
  assert.equal(rendu.vide, true);
  assert.equal(origineVisee, ORIGINE);
  assert.equal(feint.cadre.src, `${ORIGINE}/cadre/vidage.html`);
  assert.equal(feint.cadre.attributs.sandbox, "allow-scripts allow-same-origin");
  assert.equal(feint.cadre.retire, true);
});

test("une page MUETTE : la borne de la coquille conclut « non », et retire le cadre", async () => {
  const feint = documentFeint(() => {});
  const rendu = await viderLAdresseApplicative({
    origineApplicative: ORIGINE,
    naitre: NEE,
    delaiMs: 30,
    ...feint,
  });
  assert.deepEqual(rendu, { vide: false, motif: "sans-reponse" });
  assert.equal(feint.cadre.retire, true);
});

test("la NAISSANCE s'inscrit après le vidage ; non inscrite, c'est « non » ; non vide, rien n'est inscrit", async () => {
  for (const [vide, inscrite, attendu, essais] of [
    [true, true, true, 1],
    [true, false, false, 1],
    [false, true, false, 0],
  ]) {
    let naissances = 0;
    const naitre = async () => {
      naissances += 1;
      return inscrite;
    };
    const feint = documentFeint((port) => port.postMessage({ type: TYPES_DU_VIDAGE.rendu, vide }));
    const rendu = await viderLAdresseApplicative({ origineApplicative: ORIGINE, naitre, ...feint });
    assert.equal(rendu.vide, attendu);
    assert.equal(naissances, essais);
  }
});

test("seul un `true` franc vaut « vide »", async () => {
  for (const vide of [1, "true", undefined]) {
    const feint = documentFeint((port) => port.postMessage({ type: TYPES_DU_VIDAGE.rendu, vide }));
    const rendu = await viderLAdresseApplicative({
      origineApplicative: ORIGINE,
      naitre: NEE,
      ...feint,
    });
    assert.equal(rendu.vide, false, String(vide));
  }
});
