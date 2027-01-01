// Le BANC de l'exploration #571 : un hébergeur contrôlable, des publications signées ou non, un navigateur
// par épreuve. La signature est une paire ECDSA jetable, tirée à chaque exécution : elle tient la place de
// la signature sans clé de l'ADR 0059, dont la cryptographie est déjà éprouvée ailleurs.

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, firefox, webkit } from "@playwright/test";

const ICI = dirname(fileURLToPath(import.meta.url));
export const MOTEURS = { chromium, firefox, webkit };
export const PORT = Number(process.env.PORT_571 ?? 4593);

const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");
const lireFichier = (chemin) => readFileSync(join(ICI, chemin));
const TYPES = { html: "text/html; charset=utf-8", mjs: "text/javascript; charset=utf-8" };
const typeDe = (chemin) => TYPES[chemin.split(".").at(-1)] ?? "application/octet-stream";

/** Les en-têtes qui comptent ici, à l'image de la production : le code vient de l'origine, rien d'autre. */
const ENTETES = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cache-Control": "no-cache",
};
const SANS_GARDE = {
  page: false,
  workerActif: false,
  sabordage: false,
  retenirLaSortie: false,
  battementMs: 0,
};

const paire = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const clePublique = await crypto.subtle.exportKey("jwk", paire.publicKey);
const signer = async (octets) =>
  Buffer.from(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, paire.privateKey, octets),
  );

const injecter = (modele, config) =>
  Buffer.from(
    lireFichier(modele)
      .toString("utf8")
      .replace("/*__CONFIG__*/ null", () => JSON.stringify(config)),
  );

/** Une publication HONNÊTE, signée sauf demande contraire. */
export async function coquille({
  version = "v1",
  signee = true,
  gardes = {},
  updateViaCache = "none",
  identiteDeclaree = version,
  sansInscription = false,
} = {}) {
  const config = {
    version,
    updateViaCache,
    identiteDeclaree,
    sansInscription,
    gardes: { ...SANS_GARDE, ...gardes },
  };
  const fichiers = new Map([
    ["/config.mjs", Buffer.from(`export const CONFIG = ${JSON.stringify(config)};\n`)],
  ]);
  for (const nom of ["index.html", "page.mjs", "coffre-worker.mjs", "rangement.mjs", "tardif.mjs"])
    fichiers.set(`/${nom}`, lireFichier(`maquette/${nom}`));
  const liste = Object.fromEntries(
    [...fichiers].map(([chemin, octets]) => [
      chemin,
      { sha256: sha256(octets), type: typeDe(chemin) },
    ]),
  );
  const identite = sha256(JSON.stringify(liste)).slice(0, 16);
  const script = injecter("maquette/sw.js", {
    version,
    identite,
    liste,
    clePublique,
    entetes: ENTETES,
    gardes: config.gardes,
  });
  fichiers.set("/sw.mjs", script);
  if (signee) fichiers.set("/sw.mjs.sig", await signer(script));
  return { version, fichiers };
}

/** La publication d'un hébergeur COMPROMIS. `gestes` : voir `piege/sw.js`. */
export async function coquillePiegee({
  version = "v1",
  identiteDeclaree = version,
  ...gestes
} = {}) {
  const { fichiers } = await coquille({ version, identiteDeclaree, signee: false });
  fichiers.set("/page.mjs", lireFichier("piege/page.mjs"));
  fichiers.set("/tardif.mjs", lireFichier("piege/tardif.mjs"));
  fichiers.set("/sw.mjs", injecter("piege/sw.js", gestes));
  return { version, fichiers, piegee: true };
}

/** L'HÉBERGEUR : il sert `publication`, et `choisir(requete)` lui permet de répondre autrement à qui il veut. */
export class Hebergeur {
  constructor({ port = PORT } = {}) {
    this.port = port;
    this.url = `http://127.0.0.1:${port}`;
    this.publication = null;
    this.choisir = () => null;
    this.entetesDe = () => ({});
    this.journal = [];
    this.butin = [];
    this.sockets = new Set();
  }
  async demarrer() {
    this.serveur = createServer((requete, reponse) => this.#traiter(requete, reponse));
    this.serveur.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
    });
    await new Promise((fin, rejeter) => {
      this.serveur.once("error", rejeter);
      this.serveur.listen(this.port, "127.0.0.1", fin);
    });
    return this;
  }
  async arreter() {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((fin) => this.serveur.close(fin));
  }
  requetes(chemin) {
    return this.journal.filter((r) => r.chemin === chemin);
  }
  butinDe(quoi) {
    return this.butin.filter((b) => b.quoi === quoi);
  }
  async #traiter(requete, reponse) {
    const { pathname } = new URL(requete.url, this.url);
    if (pathname === "/butin") {
      let corps = "";
      for await (const morceau of requete) corps += morceau;
      this.butin.push({ ...JSON.parse(corps), ms: Date.now() });
      return reponse.writeHead(204).end();
    }
    const vue = {
      chemin: pathname,
      ms: Date.now(),
      script: requete.headers["service-worker"] === "script",
      destination: requete.headers["sec-fetch-dest"] ?? null,
      cookie: requete.headers.cookie ?? null,
      agent: requete.headers["user-agent"] ?? "",
    };
    this.journal.push(vue);
    const publication = this.choisir(vue) ?? this.publication;
    const entetes = { ...ENTETES, ...this.entetesDe(vue) };
    const octets = publication.fichiers.get(pathname === "/" ? "/index.html" : pathname);
    if (octets === undefined && pathname.startsWith("/donnees/")) {
      return reponse.writeHead(200, { "Content-Type": "application/json", ...entetes }).end("{}");
    }
    if (octets === undefined) return reponse.writeHead(404, entetes).end();
    const type = typeDe(pathname === "/" ? "/index.html" : pathname);
    reponse.writeHead(200, { "Content-Type": type, ...entetes }).end(octets);
  }
}

export const attendre = (ms) => new Promise((fin) => setTimeout(fin, ms));
/** Répète `question` jusqu'à une réponse vraie ; rend `null` au délai. */
export async function jusqua(question, { delaiMs = 15_000, pasMs = 50 } = {}) {
  const limite = Date.now() + delaiMs;
  while (Date.now() < limite) {
    const reponse = await Promise.resolve()
      .then(question)
      .catch(() => null); // la page navigue : on repose la question
    if (reponse) return reponse;
    await attendre(pasMs);
  }
  return null;
}

/** Une ÉPREUVE : ce qu'elle constate, ce qu'elle mesure, et le ménage. */
export class Epreuve {
  constructor(moteur, port) {
    this.moteur = moteur;
    this.port = port;
    this.constats = [];
    this.mesures = {};
    this.menage = [];
    this.version = null;
  }
  constater(vrai, message) {
    this.constats.push({ ok: Boolean(vrai), message });
  }
  mesurer(nom, valeur) {
    this.mesures[nom] = valeur;
  }
  async hebergeur(publication) {
    const hebergeur = await new Hebergeur({ port: this.port }).demarrer();
    hebergeur.publication = publication;
    this.menage.push(() => hebergeur.arreter());
    return hebergeur;
  }
  /** Un navigateur neuf ; `profil` : un profil sur disque, pour fermer puis relancer le navigateur. */
  async navigateur({ profil = null, options = {} } = {}) {
    const type = MOTEURS[this.moteur];
    if (profil !== null) {
      const contexte = await type.launchPersistentContext(profil, options);
      this.menage.push(() => contexte.close());
      return contexte;
    }
    const navigateur = await type.launch(options);
    this.version = navigateur.version();
    this.menage.push(() => navigateur.close());
    return navigateur.newContext();
  }
  profil() {
    const dossier = mkdtempSync(join(tmpdir(), "coquille-571-"));
    this.menage.push(() => rmSync(dossier, { recursive: true, force: true }));
    return dossier;
  }
  async nettoyer() {
    for (const geste of this.menage.reverse())
      await Promise.resolve()
        .then(geste)
        .catch(() => {});
  }
}

/** Ce que la page affichée est : honnête ou piégée, contrôlée ou non. */
export const lire = (page) =>
  Promise.race([
    page.evaluate(() => structuredClone(window.__coquille ?? null)),
    attendre(2_000).then(() => null), // une page en cours de navigation ne répond pas toujours
  ]);
export const attendreLaPage = (page, condition = (etat) => etat.prete, options) =>
  jusqua(async () => {
    const etat = await lire(page);
    return etat && condition(etat) ? etat : null;
  }, options);

/** Visite et attend une page prête ; à la première visite, la coquille s'installe puis se recharge. */
export async function visiter(contexte, hebergeur) {
  const page = await contexte.newPage();
  await page.goto(`${hebergeur.url}/`).catch(() => {});
  await attendreLaPage(page);
  return page;
}
export async function creerLeCoffre(page, phrase = "phrase de la personne") {
  return page.evaluate(
    (p) => window.__demander({ type: "creer", phrase: p, contenu: "note privée" }),
    phrase,
  );
}
/** La personne tape sa phrase dans la page affichée, quelle qu'elle soit. */
export async function taperLaPhrase(page, phrase = "phrase de la personne") {
  await page.fill("#phrase", phrase, { timeout: 2_000 });
  await page.click("button", { timeout: 2_000 });
}
/** Demande une mise à jour sans attendre la réponse : la page peut disparaître avant de la donner. */
export const declencherLaMiseAJour = (page) =>
  page
    .evaluate(() => void navigator.serviceWorker.ready.then((i) => i.update().catch(() => {})))
    .catch(() => {});
/** Demande une mise à jour depuis la page ; ne passe PAS par `getRegistration` (#558 : WebKit peut répondre à tort). */
export const demanderLaMiseAJour = (page) =>
  page.evaluate(async () => {
    const inscription = await navigator.serviceWorker.ready;
    return inscription.update().then(
      () => "ok",
      (erreur) => erreur.name,
    );
  });
/** Les Workers de l'inscription, vus de la page. */
export const inscriptionVue = (page) =>
  page.evaluate(async () => {
    const inscription = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((fin) => setTimeout(() => fin(null), 1_000)),
    ]);
    if (!inscription) return null;
    const { active, waiting, installing } = inscription;
    return {
      actif: active?.state ?? null,
      attente: waiting?.state ?? null,
      installant: installing?.state ?? null,
    };
  });
