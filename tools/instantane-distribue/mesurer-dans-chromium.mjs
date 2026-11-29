#!/usr/bin/env node
// MESURE dans Chromium le PREMIER démarrage d'un coffre neuf, à froid ou par instantané distribué
// (#349, ADR 0057). Banc local, hors intégration continue : il boote un guest Linux par essai.
//
//     node tools/instantane-distribue/mesurer-dans-chromium.mjs --descripteur artifacts/application.json \
//       [--essais 1] [--etiquette instantane] [--headed]
//
// Pour chaque essai : un PROFIL NEUF, les deux serveurs de `tools/serve.mjs` sur des ports de banc
// (4293/4294, jamais ceux du mainteneur), puis le parcours d'une personne — créer le coffre, recevoir
// et recopier le code, verrouiller, rouvrir par le code, « Démarrer l'application ». Le descripteur
// donné est copié sous `artifacts/application.json` pendant la mesure, puis l'original est remis.
//
// Relevé : la durée du clic à la première réponse de l'application (`#cycle-etat`), le compte rendu
// publié (`#coquille-rapport` : instantané, crochets, repli), le jeton CSRF de la page servie, et la
// mémoire RÉSIDENTE et PRIVÉE de tous les processus de Chromium (CDP `SystemInfo.getProcessInfo`,
// relevée au système par `tools/memoire-processus.mjs`), au pic, pendant le démarrage.

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "@playwright/test";

import { relever } from "../memoire-processus.mjs";
import { chargeMachine, RACINE } from "./distribution-locale.mjs";

const lire = (nom, defaut) => {
  const rang = process.argv.indexOf(nom);
  return rang === -1 ? defaut : process.argv[rang + 1];
};
const PORT_COQUILLE = 4293;
const PORT_APPLICATION = 4294;
const COQUILLE = `http://127.0.0.1:${PORT_COQUILLE}`;
const PHRASE = "une phrase du banc de l'instantané distribué assez longue";
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
const BUDGET_DEMARRAGE_MS = 1_200_000;

function serveur(role, hote, port) {
  const args = ["tools/serve.mjs", "--role", role, "--host", hote, "--port", String(port)];
  if (role === "shell") args.push("--app-origin", `http://localhost:${PORT_APPLICATION}`);
  return spawn(process.execPath, args, { cwd: RACINE, stdio: "ignore" });
}

async function attendreLeServeur(url) {
  for (let essai = 0; essai < 100; essai += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // pas encore à l'écoute
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`serveur muet : ${url}`);
}

/** Échantillonne la mémoire de l'arbre de Chromium ; rend le pic à l'arrêt. */
function echantillonner(nav) {
  let arrete = false;
  const pic = { residentOctets: 0, priveOctets: 0, releves: 0 };
  const boucle = (async () => {
    while (!arrete) {
      try {
        const { processInfo } = await nav.send("SystemInfo.getProcessInfo");
        const parPid = relever(processInfo.map((p) => p.id));
        let resident = 0;
        let prive = 0;
        for (const releve of parPid.values()) {
          resident += releve.residentOctets;
          prive += releve.priveOctets ?? 0;
        }
        pic.residentOctets = Math.max(pic.residentOctets, resident);
        pic.priveOctets = Math.max(pic.priveOctets, prive);
        pic.releves += 1;
      } catch {
        if (arrete) break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();
  return async () => {
    arrete = true;
    await boucle;
    const gio = (o) => Number((o / 2 ** 30).toFixed(2));
    return {
      residentGio: gio(pic.residentOctets),
      priveGio: gio(pic.priveOctets),
      releves: pic.releves,
    };
  };
}

async function parcoursJusquAuDemarrage(page) {
  const bouton = (nom) => page.getByRole("button", { name: nom, exact: true });
  const titre = (nom) => page.getByRole("heading", { name: nom, exact: true });
  await page.goto(`${COQUILLE}/index.html`, { waitUntil: "load" });
  await titre("Créer votre coffre").waitFor({ state: "visible", timeout: 60_000 });
  await bouton("Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton("Créer mon coffre").click();
  await titre("Recevoir votre code de récupération").waitFor({ timeout: 180_000 });
  await bouton("Afficher mon code de récupération").click();
  const code = (await page.getByText(FORME_DU_CODE).textContent()).trim();
  await bouton("J'ai recopié mon code").click();
  await titre("Vérifier votre code de récupération").waitFor({ timeout: 60_000 });
  await Promise.all([page.waitForEvent("load"), bouton("Verrouiller mon coffre").click()]);
  const champ = page.getByLabel("Code de récupération", { exact: true });
  await champ.waitFor({ state: "visible", timeout: 180_000 });
  await champ.fill(code);
  await champ.press("Enter");
  await titre("Travailler dans l'application").waitFor({ timeout: 180_000 });
  return bouton("Démarrer l'application");
}

async function unEssai() {
  const profil = mkdtempSync(join(tmpdir(), "vault-instantane-distribue-"));
  const contexte = await chromium.launchPersistentContext(profil, {
    headless: !process.argv.includes("--headed"),
    viewport: { width: 1280, height: 850 },
  });
  const nav = await contexte.browser().newBrowserCDPSession();
  try {
    const page = contexte.pages()[0] ?? (await contexte.newPage());
    const demarrer = await parcoursJusquAuDemarrage(page);
    const charge = await chargeMachine();
    const arreterLaSonde = echantillonner(nav);
    const depart = performance.now();
    await demarrer.click();
    await page.waitForFunction(
      () =>
        /application-demarree|demarrage-refuse/.test(
          globalThis.document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: BUDGET_DEMARRAGE_MS, polling: 250 },
    );
    const clicJusquaApplicationMs = Math.round(performance.now() - depart);
    const memoire = await arreterLaSonde();
    const rapport = JSON.parse(await page.locator("#coquille-rapport").textContent());
    const cadre = page.frameLocator("#document-applicatif").frameLocator("#application-servie");
    // La page servie est relevée, pas exigée : un démarrage refusé doit encore rendre son rapport.
    const pageServie = await cadre
      .locator("body")
      .innerText({ timeout: 60_000 })
      .then((texte) => texte.slice(0, 160))
      .catch((erreur) => `illisible : ${erreur.message.split("\n")[0]}`);
    const csrf = await cadre
      .locator('meta[name="csrf-token"]')
      .getAttribute("content", { timeout: 10_000 })
      .catch(() => null);
    const compte = rapport.application?.compte ?? rapport.application ?? {};
    return {
      charge,
      clicJusquaApplicationMs,
      memoire,
      demarree: rapport.application?.demarree ?? null,
      motif: rapport.application?.motif ?? null,
      code: rapport.application?.code ?? null,
      instantane: compte.instantane ?? null,
      instantaneUtilise: compte.instantaneUtilise ?? null,
      repliDistribue: compte.repliDistribue ?? null,
      bootMs: compte.bootMs ?? null,
      decomposition: compte.decomposition ?? null,
      installation: rapport.application?.installation ?? null,
      csrf,
      pageServie,
      etatDuCycle: await page.locator("#cycle-etat").textContent(),
    };
  } finally {
    await contexte.close();
    rmSync(profil, { recursive: true, force: true });
  }
}

const descripteur = lire("--descripteur", "artifacts/application.json");
const essais = Number(lire("--essais", "1"));
const servi = join(RACINE, "artifacts", "application.json");
const sauvegarde = `${servi}.banc-${process.pid}`;
if (existsSync(servi)) renameSync(servi, sauvegarde);
copyFileSync(join(RACINE, descripteur), servi);
const serveurs = [
  serveur("shell", "127.0.0.1", PORT_COQUILLE),
  serveur("app", "localhost", PORT_APPLICATION),
];
const rapport = { descripteur, etiquette: lire("--etiquette", null), essais: [] };
try {
  await attendreLeServeur(`${COQUILLE}/index.html`);
  for (let essai = 0; essai < essais; essai += 1) {
    const mesure = await unEssai();
    rapport.essais.push(mesure);
    process.stderr.write(`${JSON.stringify(mesure)}\n`);
  }
} finally {
  for (const s of serveurs) s.kill();
  rmSync(servi, { force: true });
  if (existsSync(sauvegarde)) renameSync(sauvegarde, servi);
}
process.stdout.write(`${JSON.stringify(rapport, null, 2)}\n`);
process.exit(0);
