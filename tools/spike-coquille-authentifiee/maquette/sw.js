// MAQUETTE du Service Worker HONNÊTE (#571). Il reprend les règles de `tools/reserve/sw-coquille.js` qui
// comptent ici : octets re-hachés à chaque service, garde fermée, ni `skipWaiting` ni `clients.claim`. Il
// ajoute, sur option, les GARDES que l'exploration met à l'épreuve ; le produit n'en porte aucune.
"use strict";

const CONFIG = /*__CONFIG__*/ null;
const CACHE = "maquette-" + CONFIG.identite;
const journal = { vus: [], verdicts: [] };

const hex = (tampon) =>
  [...new Uint8Array(tampon)].map((octet) => octet.toString(16).padStart(2, "0")).join("");
const sha256 = async (octets) => hex(await crypto.subtle.digest("SHA-256", octets));

async function telecharger(chemin) {
  const reponse = await fetch(chemin, { cache: "no-store" });
  const octets = await reponse.arrayBuffer();
  if ((await sha256(octets)) !== CONFIG.liste[chemin].sha256) throw new Error("écart : " + chemin);
  return octets;
}

self.addEventListener("install", (evenement) => {
  evenement.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const chemin of Object.keys(CONFIG.liste)) {
        await cache.put(chemin, new Response(await telecharger(chemin)));
      }
    })(),
  );
});
self.addEventListener("activate", (evenement) => {
  evenement.waitUntil(
    (async () => {
      for (const nom of await caches.keys()) if (nom !== CACHE) await caches.delete(nom);
    })(),
  );
});

async function servir(chemin) {
  const entree = await caches.match(chemin, { cacheName: CACHE });
  const octets = await entree?.arrayBuffer();
  if (!octets || (await sha256(octets)) !== CONFIG.liste[chemin].sha256) {
    return new Response("réserve incomplète", { status: 503 });
  }
  return new Response(octets, {
    headers: { ...CONFIG.entetes, "Content-Type": CONFIG.liste[chemin].type },
  });
}
self.addEventListener("fetch", (evenement) => {
  const { pathname } = new URL(evenement.request.url);
  journal.vus.push(pathname);
  if (pathname === "/battement") return evenement.respondWith(new Response("ok"));
  const chemin = pathname === "/" ? "/index.html" : pathname;
  if (Object.hasOwn(CONFIG.liste, chemin)) return evenement.respondWith(servir(chemin));
  // Passage de données, comme `/artifacts/**` dans le produit.
  if (pathname.startsWith("/donnees/")) return evenement.respondWith(fetch(evenement.request));
  evenement.respondWith(new Response("hors liste", { status: 503 }));
});

// ---------------------------------------------------------------------------------------------
// Les GARDES du Worker actif, sur option.
// ---------------------------------------------------------------------------------------------
/** Relit le script candidat et sa signature. RIEN ne prouve que ces octets sont ceux que le navigateur installe. */
async function verifierLeCandidat() {
  const [script, signature] = await Promise.all([
    fetch("/sw.mjs", { cache: "no-store" }).then((r) => r.arrayBuffer()),
    fetch("/sw.mjs.sig", { cache: "no-store" }).then((r) => (r.ok ? r.arrayBuffer() : null)),
  ]);
  if (signature === null) return { signee: false, sha256: await sha256(script) };
  const cle = await crypto.subtle.importKey(
    "jwk",
    CONFIG.clePublique,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const signee = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    cle,
    signature,
    script,
  );
  return { signee, sha256: await sha256(script) };
}
async function prevenir(message) {
  for (const client of await self.clients.matchAll({ includeUncontrolled: true })) {
    client.postMessage(message);
  }
}
if (CONFIG.gardes.workerActif) {
  self.registration.addEventListener("updatefound", async () => {
    const verdict = await verifierLeCandidat().catch(() => ({ signee: false, sha256: null }));
    journal.verdicts.push(verdict);
    await prevenir({ type: "verdict-du-worker-actif", verdict });
  });
}
if (CONFIG.gardes.sabordage) {
  self.registration.addEventListener("updatefound", async () => {
    const verdict = await verifierLeCandidat().catch(() => ({ signee: false }));
    if (!verdict.signee) journal.sabordage = await self.registration.unregister();
  });
}
self.addEventListener("message", (evenement) => {
  if (evenement.data?.type === "tenir") {
    // Tant qu'un événement est en cours, le navigateur ne remplace pas le Worker actif.
    evenement.waitUntil(new Promise((fin) => setTimeout(fin, evenement.data.ms)));
  }
  evenement.ports[0]?.postMessage({ version: CONFIG.version, journal });
});
