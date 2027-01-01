// Le BANC de la mesure #603 : les deux adresses du produit, sous leurs vrais noms, sans Internet.
//
// Les navigateurs passent par un mandataire local qui ne connaît que ces deux noms et refuse tout le
// reste. Les noms comptent : `pages.dev` est un suffixe public, donc les deux adresses sont deux SITES
// distincts, et c'est ce qui décide du partitionnement du stockage dans le cadre.
//
// Ce qui est servi est l'arbre PUBLIÉ (`tools/publier.mjs`) sous ses propres `_headers`. Les fichiers
// de la mesure s'y ajoutent par surcharge, sans rien écrire dans l'arbre.

import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import { createServer as createServerTls } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { demarrer as servirLArbre } from "../publier-servir.mjs";

export const HOTE_COQUILLE = "railsbox-vault-coquille.pages.dev";
export const HOTE_APPLICATION = "railsbox-vault-app.pages.dev";
export const ORIGINE_COQUILLE = `https://${HOTE_COQUILLE}`;
export const ORIGINE_APPLICATION = `https://${HOTE_APPLICATION}`;

export const PAGE_DE_LA_COQUILLE = `${ORIGINE_COQUILLE}/mesure/coquille.html`;
export const VIDER_PAR_ENTETE = "/cadre/vider-par-entete.html";
export const VIDER_PAR_SCRIPT = "/cadre/vider-par-script.html";
export const VIDER_PAR_LES_DEUX = "/cadre/vider-par-les-deux.html";
const REPONSE_QUI_VIDE = "/cadre/vider.txt";
const POULS = "/mesure/pouls";
export const PAGE_TEMOIN = `${ORIGINE_COQUILLE}/mesure/temoin.html`;
export const LECTURE_DIRECTE = "/cadre/lecture-directe.html";

const CLEAR_SITE_DATA = '"cache", "cookies", "storage"';
const PAGES = fileURLToPath(new URL("./pages/", import.meta.url));
const RACINE = fileURLToPath(new URL("../../", import.meta.url));
/** L'arbre publié s'écrit dans le dépôt : `tools/publier.mjs` refuse toute autre destination. */
const ARBRE = join(RACINE, "artifacts", "mesure-vidage-applicatif");

const page = (script) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Mesure #603</title></head>
<body><script type="module" src="${script}"></script></body></html>
`;
const HTML = "text/html; charset=utf-8";
const JS = "text/javascript; charset=utf-8";

const DIRE_ENTETE = `import { relire } from "/cadre/vidage.mjs";
parent.postMessage({ relecture: await relire() }, "*");
`;
const DIRE_SCRIPT = `import { relire, vider } from "/cadre/vidage.mjs";
const gestes = await vider();
parent.postMessage({ gestes, relecture: await relire() }, "*");
`;

const DIRE_LES_DEUX = `import { VOIES, relire } from "/cadre/vidage.mjs";
const gestes = await VOIES.deux();
parent.postMessage({ gestes, relecture: await relire() }, "*");
`;

/**
 * La page de vidage du blocage de Firefox : chargée AVANT que l'autre onglet n'écrive, elle vide sur
 * ordre et dit chaque étape franchie. Un battement par 200 ms dit si son fil d'exécution vit encore.
 */
const VIDER_SUR_ORDRE = `import { VOIES, inventaire, relire } from "/cadre/vidage.mjs";
const dire = (etape, reste) => parent.postMessage({ gel: etape, ...reste }, "*");
setInterval(() => dire("battement"), 200);
addEventListener("message", async ({ data }) => {
  if (data?.voie === "inventaire") return dire("inventaire", { vu: await inventaire() });
  if (!(data?.voie in VOIES)) return;
  dire("ordre-recu");
  const gestes = await VOIES[data.voie]();
  dire("gestes-finis", { gestes });
  dire("relu", { relecture: await relire() });
});
dire("arme");
`;

/**
 * Variante du banc : le Service Worker du produit, plus une garde qui refuse le script d'un Worker
 * partagé. Elle mesure une PROPOSITION ; le fichier du produit n'est pas modifié.
 */
async function serviceWorkerQuiRefuse() {
  const produit = await readFile(join(ARBRE, "application", "service-worker-du-cadre.mjs"), "utf8");
  const ecoute = 'self.addEventListener("fetch", (event) => {\n';
  if (!produit.includes(ecoute)) throw new Error("le Service Worker du cadre a changé de forme");
  return produit.replace(
    ecoute,
    `${ecoute}  if (event.request.destination === "sharedworker")
    return void event.respondWith(new Response("", { status: 403 }));\n`,
  );
}

async function surcharges({ refuserLesWorkersPartages = false }) {
  const lire = (nom) => readFile(join(PAGES, nom), "utf8");
  const [coquille, sonde, vidage, partage, pouls, tenir] = await Promise.all(
    [
      "coquille.mjs",
      "sonde.mjs",
      "vidage.mjs",
      "worker-partage.js",
      "pouls.mjs",
      "tenir-le-volume.mjs",
    ].map(lire),
  );
  const servir = (type, corps, entetes) => ({ statut: 200, type, corps, entetes });
  const origines = `export const ORIGINE_APPLICATION = ${JSON.stringify(ORIGINE_APPLICATION)};\n`;
  return {
    coquille: new Map([
      ["/mesure/coquille.html", servir(HTML, page("/mesure/coquille.mjs"))],
      ["/mesure/coquille.mjs", servir(JS, coquille)],
      ["/mesure/tenir-le-volume.mjs", servir(JS, tenir)],
      ["/mesure/pouls.mjs", servir(JS, pouls)],
      ["/mesure/temoin.html", servir(HTML, page("/mesure/pouls.mjs"))],
      ["/mesure/origines.mjs", servir(JS, origines)],
      ["/mesure/application.html", servir(HTML, page("/sonde.mjs"))],
      ["/mesure/sonde.mjs", servir(JS, sonde)],
      ["/mesure/worker-partage.js", servir(JS, partage)],
    ]),
    application: new Map([
      ...(refuserLesWorkersPartages
        ? [["/service-worker-du-cadre.mjs", servir(JS, await serviceWorkerQuiRefuse())]]
        : []),
      [
        VIDER_PAR_ENTETE,
        servir(HTML, page("/cadre/dire-entete.mjs"), { "Clear-Site-Data": CLEAR_SITE_DATA }),
      ],
      [VIDER_PAR_SCRIPT, servir(HTML, page("/cadre/dire-script.mjs"))],
      [VIDER_PAR_LES_DEUX, servir(HTML, page("/cadre/dire-les-deux.mjs"))],
      ["/cadre/vider-sur-ordre.html", servir(HTML, page("/cadre/vider-sur-ordre.mjs"))],
      ["/cadre/vider-sur-ordre.mjs", servir(JS, VIDER_SUR_ORDRE)],
      ["/cadre/dire-les-deux.mjs", servir(JS, DIRE_LES_DEUX)],
      [REPONSE_QUI_VIDE, servir("text/plain", "vide", { "Clear-Site-Data": CLEAR_SITE_DATA })],
      [LECTURE_DIRECTE, servir(HTML, page("/cadre/sonde-directe.mjs"))],
      ["/cadre/dire-entete.mjs", servir(JS, DIRE_ENTETE)],
      ["/cadre/dire-script.mjs", servir(JS, DIRE_SCRIPT)],
      ["/cadre/vidage.mjs", servir(JS, vidage)],
      ["/cadre/sonde-directe.mjs", servir(JS, sonde)],
    ]),
  };
}

/** Un certificat jetable, fabriqué à chaque exécution : aucune clé n'est versionnée. */
async function certificatJetable() {
  const dossier = await mkdtemp(join(tmpdir(), "mesure-603-tls-"));
  const [cle, certificat] = [join(dossier, "cle.pem"), join(dossier, "certificat.pem")];
  // prettier-ignore
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
    "-keyout", cle, "-out", certificat, "-subj", "/CN=mesure-603",
    "-addext", `subjectAltName=DNS:${HOTE_COQUILLE},DNS:${HOTE_APPLICATION}`,
  ], { stdio: "ignore" });
  const paire = { key: await readFile(cle), cert: await readFile(certificat) };
  await rm(dossier, { recursive: true });
  return paire;
}

const ecouter = (serveur) =>
  new Promise((tenu, echoue) => {
    serveur.once("error", echoue);
    serveur.listen(0, "127.0.0.1", () => tenu(serveur.address().port));
  });

/** À appeler une fois par exécution : chaque cas démarre ensuite ses propres serveurs. */
export function construireLArbre() {
  // prettier-ignore
  execFileSync(process.execPath, [
    "tools/publier.mjs", "--sortie", ARBRE,
    "--origine-application", ORIGINE_APPLICATION, "--origine-coquille", ORIGINE_COQUILLE,
    "--tolerer-incomplet",
  ], { cwd: RACINE, stdio: ["ignore", "ignore", "inherit"] });
}

/** `servirLArbre` rend le port DEMANDÉ : on en réserve donc un libre avant de le lui donner. */
async function servir(nom, fichiers) {
  const reserve = createServer();
  const port = await ecouter(reserve);
  await new Promise((ferme) => reserve.close(ferme));
  const serveur = await servirLArbre({
    arbre: join(ARBRE, nom),
    host: "127.0.0.1",
    port,
    retires: [],
    surcharge: (chemin) => fichiers.get(chemin) ?? null,
  });
  return { port, serveur };
}

/** @returns {Promise<{ mandataire: string, journal: () => string[], arreter: () => Promise<void> }>} */
export async function demarrerLeBanc(variante = {}) {
  const fichiers = await surcharges(variante);
  const coquille = await servir("coquille", fichiers.coquille);
  const application = await servir("application", fichiers.application);
  const ports = { [HOTE_COQUILLE]: coquille.port, [HOTE_APPLICATION]: application.port };

  /** Le pouls des pages et les ordres qui les attendent : un canal qui ne passe PAS par Playwright. */
  const pouls = [];
  const ordres = new Map();
  const tls = createServerTls(await certificatJetable(), (requete, reponse) => {
    const url = new URL(requete.url, ORIGINE_COQUILLE);
    if (requete.headers.host === HOTE_COQUILLE && url.pathname === POULS) {
      const etat = JSON.parse(url.searchParams.get("etat"));
      pouls.push({ recuA: Date.now(), ...etat });
      const ordre = ordres.get(etat.qui)?.shift() ?? null;
      reponse.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return void reponse.end(JSON.stringify(ordre));
    }
    const port = ports[requete.headers.host];
    if (port === undefined) return void reponse.writeHead(421).end();
    const amont = request(
      { host: "127.0.0.1", port, path: requete.url, method: requete.method },
      (recue) => {
        reponse.writeHead(recue.statusCode, recue.headers);
        recue.pipe(reponse);
      },
    );
    amont.on("error", () => reponse.destroy());
    requete.pipe(amont);
  });
  const portTls = await ecouter(tls);

  const refuses = new Set();
  const mandataire = createServer((requete, reponse) => reponse.writeHead(403).end());
  mandataire.on("connect", (requete, socket, tete) => {
    socket.on("error", () => socket.destroy());
    if (ports[requete.url.replace(/:443$/u, "")] === undefined) {
      refuses.add(requete.url);
      return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
    const amont = connect(portTls, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      amont.write(tete);
      amont.pipe(socket).pipe(amont);
    });
    amont.on("error", () => socket.destroy());
  });
  const portMandataire = await ecouter(mandataire);

  return {
    mandataire: `http://127.0.0.1:${portMandataire}`,
    /** Les chemins demandés à l'adresse APPLICATIVE, dans l'ordre. */
    journal: () => application.serveur.journal.map(({ chemin }) => chemin),
    pouls,
    ordonner: (qui, ordre) => ordres.set(qui, [...(ordres.get(qui) ?? []), ordre]),
    hotesRefuses: () => [...refuses],
    arreter: async () => {
      for (const serveur of [tls, mandataire]) {
        serveur.closeAllConnections();
        serveur.close();
      }
      await Promise.all([coquille.serveur.arreter(), application.serveur.arreter()]);
    },
  };
}
