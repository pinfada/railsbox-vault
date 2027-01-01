// La FAUSSE COQUILLE de la mesure #603 : coquille et guest à la fois, sans machine virtuelle.
//
// Elle est servie par l'adresse de la coquille, sous ses en-têtes publiés, et encadre le VRAI courtier
// avec le bac à sable du produit, jeton pour jeton. Elle répond aux requêtes relayées comme Rails le
// ferait. Ce qu'elle ne joue pas : le coffre, le Worker de confiance et l'émulateur.

import {
  TYPES_APPLICATIFS,
  decoderMessage,
  enveloppeDeMessage,
} from "/src/coquille/contrat-de-messages.mjs";
import { CODES_REFUS_COQUILLE } from "/src/coquille/refus-de-coquille.mjs";
import { ORIGINE_APPLICATION } from "./origines.mjs";
import { prendreLeVolume } from "./pouls.mjs";

const SANDBOX_DU_PRODUIT = "allow-scripts allow-same-origin allow-forms";

const RENDUS = {
  "/": { type: "text/html; charset=utf-8", fichier: "application.html" },
  "/a-moi/": { type: "text/html; charset=utf-8", fichier: "application.html" },
  "/sonde.mjs": { type: "text/javascript", fichier: "sonde.mjs" },
  "/worker-partage.js": { type: "text/javascript", fichier: "worker-partage.js" },
};

/** Ce que A fait d'elle-même à l'ouverture, sans Playwright : des options de `sonde.vivre`, ou rien. */
let programme = null;
const lancer = (options) => `<script type="module">
import { vivre } from "/sonde.mjs";
const dire = (gel) => top.postMessage({ gel }, "*");
setInterval(() => dire("battement"), 200);
await vivre(${JSON.stringify(options)});
dire("a-vivante");
</script></body>`;

let demarree = true;
let cadre = null;
let portDuCadre = null;
/** Les chemins que le courtier a demandés : ils disent si un document s'est vraiment chargé. */
const relayes = [];

async function rendre(chemin) {
  const rendu = RENDUS[new URL(chemin, location.origin).pathname];
  if (!rendu) return { statut: 404, entetes: { "content-type": "text/plain" }, corps: "" };
  let texte = await (await fetch(new URL(rendu.fichier, import.meta.url))).text();
  if (programme && chemin === "/") texte = texte.replace("</body>", lancer(programme));
  let binaire = "";
  for (const octet of new TextEncoder().encode(texte)) binaire += String.fromCharCode(octet);
  return { statut: 200, entetes: { "content-type": rendu.type }, corps: btoa(binaire) };
}

function servirLeRelais(port) {
  portDuCadre = port;
  port.addEventListener("message", async (event) => {
    const decode = decoderMessage(event.data);
    if (!decode.ok || decode.type !== TYPES_APPLICATIFS.requeteHttp) return;
    const { correlation, chemin } = decode.message;
    relayes.push(new URL(chemin, location.origin).pathname);
    if (!demarree) {
      const code = CODES_REFUS_COQUILLE.applicationNonDemarree;
      port.postMessage(
        enveloppeDeMessage(TYPES_APPLICATIFS.refus, { code, message: code, correlation }),
      );
      return;
    }
    const reponse = await rendre(chemin);
    port.postMessage(
      enveloppeDeMessage(TYPES_APPLICATIFS.requeteHttpReponse, { correlation, ...reponse }),
    );
  });
  port.start();
}

window.addEventListener("message", (event) => {
  if (cadre === null || event.source !== cadre.contentWindow) return;
  if (event.origin !== ORIGINE_APPLICATION) return;
  const decode = decoderMessage(event.data);
  if (!decode.ok || decode.type !== TYPES_APPLICATIFS.annonce) return;
  const canal = new MessageChannel();
  servirLeRelais(canal.port1);
  event.source.postMessage(enveloppeDeMessage(TYPES_APPLICATIFS.octroi), ORIGINE_APPLICATION, [
    canal.port2,
  ]);
});

function encadrer(chemin, id) {
  const element = document.createElement("iframe");
  element.id = id;
  element.setAttribute("sandbox", SANDBOX_DU_PRODUIT);
  element.src = new URL(chemin, ORIGINE_APPLICATION).href;
  document.body.append(element);
  return element;
}

/** Encadre le vrai courtier. `demarree: false` : l'application n'a pas encore démarré, comme au produit. */
function monter({ dejaDemarree = true, vivre = null } = {}) {
  programme = vivre;
  demarree = dejaDemarree;
  cadre = encadrer("/document-applicatif.html", "document-applicatif");
}

/** Un autre onglet qui INSISTE : il redemande le volume sans relâche, et n'ouvre A que s'il l'obtient. */
async function insister(vivre) {
  const tentatives = { refus: 0, codes: [], obtenu: false };
  globalThis.banc.tentatives = tentatives;
  for (;;) {
    const rendu = await prendreLeVolume();
    if (rendu === "tenu") break;
    tentatives.refus += 1;
    if (!tentatives.codes.includes(rendu)) tentatives.codes.push(rendu);
    await new Promise((suite) => setTimeout(suite, 10));
  }
  tentatives.obtenu = true;
  monter({ vivre });
}

/** Encadre le document du courtier sans jamais lui accorder de port. */
function encadrerSansPort() {
  encadrer("/document-applicatif.html", "atelier");
}

/** L'application démarre : la coquille pousse une annonce de barrière, le courtier redemande la page. */
function demarrer() {
  demarree = true;
  portDuCadre.postMessage(enveloppeDeMessage(TYPES_APPLICATIFS.barriere, { barrieres: 1 }));
}

function retirer() {
  cadre?.remove();
  cadre = null;
}

/** Ouvre une page de vidage dans SON cadre et rend ce qu'elle dit, ou `null` si elle se tait. */
function vider(chemin, delaiMs = 5000) {
  const element = encadrer(chemin, "vidage");
  return new Promise((rendre) => {
    const finir = (resultat) => {
      clearTimeout(minuterie);
      window.removeEventListener("message", ecouter);
      element.remove();
      rendre(resultat);
    };
    const ecouter = (event) => {
      if (event.source !== element.contentWindow || event.origin !== ORIGINE_APPLICATION) return;
      finir(event.data);
    };
    const minuterie = setTimeout(() => finir(null), delaiMs);
    window.addEventListener("message", ecouter);
  });
}

/** Retire l'application et vide dans la même tâche : la fenêtre la plus étroite pour une course. */
function retirerPuisVider(chemin) {
  retirer();
  return vider(chemin);
}

globalThis.banc = {
  relayes,
  encadrerSansPort,
  monter,
  insister,
  demarrer,
  retirer,
  vider,
  retirerPuisVider,
};
document.documentElement.dataset.banc = "pret";
