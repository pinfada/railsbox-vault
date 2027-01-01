#!/usr/bin/env node
// MESURE le PREMIER démarrage à froid dans Chromium, à débit fixé (#444). Protocole écrit :
// `docs/mesures/2026-12-30-premier-demarrage.md`. Il sert `artifacts/application.json` tel quel.
//
//     node tools/mesurer-premier-demarrage.mjs --etiquette reference [--essais 10]
//
// Le débit est imposé par un RELAIS local placé devant `tools/serve.mjs` : toutes les réponses des
// deux origines partagent un même lien, requêtes des Workers comprises. Le parcours avant le clic est
// celui de `tools/instantane-distribue/mesurer-dans-chromium.mjs`.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const DEBIT_BITS_PAR_SECONDE = 100_000_000;
const TRANCHE = 64 * 1024;
/** Retard qu'une minuterie peut rattraper : sans lui, chaque réveil tardif abaisserait le débit. */
const RATTRAPAGE_MS = 20;

const PORT_COQUILLE = 4293;
const PORT_APPLICATION = 4294;
const DECALAGE_AMONT = 100;
/** Adresse écrite : l'écoute et la connexion peuvent résoudre localhost différemment. */
const AMONT = "127.0.0.1";
const COQUILLE = `http://127.0.0.1:${PORT_COQUILLE}`;
const ORIGINE_APPLICATION = `http://localhost:${PORT_APPLICATION}`;
const CALME_DU_CADRE_MS = 1_000;
const DELAI_DU_CALME_MS = 180_000;
const PHRASE = "une phrase du banc de mesure du premier démarrage assez longue";
const BUDGET_DEMARRAGE_MS = 1_200_000;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Plus proche rang, comme `tools/vm/mesurer-boot.mjs` : sur dix essais, p95 est le maximum. */
export function percentile(valeurs, centile) {
  if (valeurs.length === 0) throw new Error("aucune valeur à résumer");
  const triees = [...valeurs].sort((a, b) => a - b);
  return triees[Math.min(Math.ceil((centile / 100) * triees.length), triees.length) - 1];
}

export const ETAPES = Object.freeze([
  "telechargementEtPreparationMs",
  "noyauEtInitramfsMs",
  "montageMs",
  "chargementDeRailsMs",
  "premiereReponseMs",
]);

/**
 * Découpe le total (clic → première page) en étapes SANS recouvrement. La première est déduite par
 * soustraction ; les autres viennent des jalons de `decomposition-du-boot.mjs` et du pilote.
 * `lancementVersPontMs` peut être négatif (le pont démarre avant Rails quand le coffre fournit des
 * paramètres) : la somme avec `pontVersSanteMs` reste « lancement → santé ».
 */
export function decomposer({ totalMs, demarreeMs, jalons }) {
  const lire = (nom) => {
    if (!Number.isFinite(jalons?.[nom])) throw new Error(`jalon absent : ${nom}`);
    return jalons[nom];
  };
  const etapes = {
    noyauEtInitramfsMs:
      lire("initEmulateurMs") + lire("premierOctetSerieMs") + lire("noyauVersMontageMs"),
    montageMs: lire("montageVersLancementMs"),
    chargementDeRailsMs: lire("lancementVersPontMs") + lire("pontVersSanteMs"),
    premiereReponseMs: lire("invariantMs") + (totalMs - demarreeMs),
  };
  const reste = totalMs - Object.values(etapes).reduce((a, b) => a + b, 0);
  if (reste < 0) throw new Error(`les jalons dépassent le total de ${-reste} ms`);
  return { telechargementEtPreparationMs: reste, ...etapes };
}

/** Médiane et p95 du total et de chaque étape, sur les essais réussis. */
export function resumer(essais) {
  const reussis = essais.filter((e) => e.echec === undefined);
  if (reussis.length === 0) return { reussis: 0, echoues: essais.length };
  const serie = (lire) => {
    const valeurs = reussis.map(lire);
    return { p50: percentile(valeurs, 50), p95: percentile(valeurs, 95) };
  };
  return {
    reussis: reussis.length,
    echoues: essais.length - reussis.length,
    totalMs: serie((e) => e.totalMs),
    depuisCreerMonCoffreMs: serie((e) => e.depuisCreerMonCoffreMs),
    etapes: Object.fromEntries(ETAPES.map((nom) => [nom, serie((e) => e.etapes[nom])])),
  };
}

/** Un LIEN partagé : chaque envoi réserve son créneau, et les créneaux occupés sont gardés. */
export function creerLien(debit, maintenant = () => performance.now()) {
  let libre = 0;
  let creneaux = [];
  return {
    /** Réserve le temps de transmettre `octets` ; rend l'attente avant que le dernier soit passé. */
    reserver(octets) {
      const t = maintenant();
      // Au-delà du rattrapage, le lien était au repos : aucune rafale n'est rendue ensuite.
      const debut = t - libre > RATTRAPAGE_MS ? t : libre;
      libre = debut + (octets * 8000) / debit;
      creneaux.push({ debut, fin: libre, octets });
      return Math.max(0, libre - t);
    },
    /** Ce que le lien a porté entre `depuis` et `jusqua`, et avant `depuis`. */
    releve(depuis, jusqua) {
      let occupeMs = 0;
      let octetsApres = 0;
      let octetsAvant = 0;
      let dernierMs = 0;
      for (const { debut, fin, octets } of creneaux) {
        const dans = Math.max(0, Math.min(fin, jusqua) - Math.max(debut, depuis));
        occupeMs += dans;
        if (fin > debut) octetsApres += (octets * dans) / (fin - debut);
        const avant = Math.max(0, Math.min(fin, depuis) - debut);
        if (fin > debut) octetsAvant += (octets * avant) / (fin - debut);
        if (dans > 0) dernierMs = Math.max(dernierMs, Math.min(fin, jusqua) - depuis);
      }
      return {
        octetsAvantLeClic: Math.round(octetsAvant),
        octetsApresLeClic: Math.round(octetsApres),
        lienOccupeApresLeClicMs: Math.round(occupeMs),
        dernierOctetApresLeClicMs: Math.round(dernierMs),
      };
    },
    vider() {
      creneaux = [];
    },
  };
}

/** Relais HTTP vers `amont`, à travers `lien`. Les en-têtes, `Host` compris, passent tels quels. */
export function creerRelais({ amont, lien }) {
  return createServer((entree, sortie) => {
    const sortant = request(
      new URL(entree.url, amont),
      { method: entree.method, headers: entree.headers },
      async (reponse) => {
        sortie.writeHead(reponse.statusCode, reponse.headers);
        try {
          for await (const morceau of reponse) {
            for (let rang = 0; rang < morceau.length; rang += TRANCHE) {
              const tranche = morceau.subarray(rang, rang + TRANCHE);
              const attente = lien.reserver(tranche.length);
              if (attente > 1) await pause(attente);
              if (sortie.destroyed) return reponse.destroy();
              if (!sortie.write(tranche)) await once(sortie, "drain");
            }
          }
          sortie.end();
        } catch {
          sortie.destroy();
        }
      },
    );
    sortant.on("error", () => sortie.destroy());
    sortie.on("close", () => sortant.destroy());
    entree.pipe(sortant);
  });
}

function serveur(role, hote, port) {
  const args = [
    "tools/serve.mjs",
    "--role",
    role,
    "--host",
    AMONT,
    "--port",
    String(port + DECALAGE_AMONT),
    "--alias",
    `${hote}:${port}`,
  ];
  if (role === "shell") args.push("--app-origin", `http://localhost:${PORT_APPLICATION}`);
  return spawn(process.execPath, args, { stdio: ["ignore", "ignore", "inherit"] });
}

async function attendreLeServeur(url) {
  for (let essai = 0; essai < 100; essai += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // pas encore à l'écoute
    }
    await pause(200);
  }
  throw new Error(`serveur muet : ${url}`);
}

/** L'application d'abord (ADR 0043) : aucun code ni verrouillage avant le premier démarrage. */
async function parcoursJusquAuDemarrage(page) {
  const bouton = (nom) => page.getByRole("button", { name: nom, exact: true });
  const titre = (nom) => page.getByRole("heading", { name: nom, exact: true });
  await page.goto(`${COQUILLE}/index.html`, { waitUntil: "load" });
  await titre("Créer votre coffre").waitFor({ state: "visible", timeout: 60_000 });
  await bouton("Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  const creation = performance.now();
  await bouton("Créer mon coffre").click();
  await titre("Travailler dans l'application").waitFor({ timeout: 180_000 });
  const demarrer = bouton("Démarrer l'application");
  await demarrer.waitFor({ state: "visible", timeout: 60_000 });
  return { demarrer, creation };
}

async function lirePageServie(page) {
  const corps = page
    .frameLocator("#document-applicatif")
    .frameLocator("#application-servie")
    // Le cadre marque ses pages d'attente et de refus avec data-cadre.
    .locator("html:not([data-cadre]) > body");
  await corps.filter({ hasText: /\S/ }).waitFor({ state: "visible", timeout: 300_000 });
  const affichee = performance.now();
  const texte = (await corps.innerText()).slice(0, 200);
  if (/something went wrong|exception caught/i.test(texte)) {
    throw new Error(`page d'erreur servie : ${texte}`);
  }
  return { affichee, texte };
}

/**
 * Suit les requêtes de l'origine applicative dès l'ouverture. La période de calme commence au
 * plus tôt à l'affichage. Une requête en cours ou une nouvelle demande repousse le relevé.
 */
export function observerLeReseauDuCadre(page) {
  const enCours = new Set();
  let derniereActivite = 0;
  page.on("request", (requete) => {
    if (!requete.url().startsWith(`${ORIGINE_APPLICATION}/`)) return;
    enCours.add(requete);
    derniereActivite = performance.now();
  });
  const finir = (requete) => {
    if (enCours.delete(requete)) derniereActivite = performance.now();
  };
  page.on("requestfinished", finir);
  page.on("requestfailed", finir);

  return async () => {
    const debut = performance.now();
    while (performance.now() - debut < DELAI_DU_CALME_MS) {
      const calmeDepuis = Math.max(debut, derniereActivite);
      if (enCours.size === 0 && performance.now() - calmeDepuis >= CALME_DU_CADRE_MS) return;
      await pause(100);
    }
    throw new Error("Le réseau du cadre n'est pas resté calme pendant une seconde.");
  };
}

async function lireLesRefus(page) {
  const { requetesRefusees, refusDeRequete } = JSON.parse(
    await page.locator("#coquille-rapport").textContent(),
  );
  if (!Number.isSafeInteger(requetesRefusees) || !refusDeRequete) {
    throw new Error("Le relevé des refus est absent du rapport de la coquille.");
  }
  return { requetesRefusees, refusDeRequete };
}

async function unEssai({
  lien,
  chromium,
  reglages,
  chargeMachine,
  observer,
  jusquaSante,
  verifierAffichage,
}) {
  const profil = mkdtempSync(join(tmpdir(), "vault-premier-demarrage-"));
  lien.vider();
  const contexte = await chromium.launchPersistentContext(profil, {
    ...reglages.launchOptions,
    channel: reglages.channel,
    viewport: { width: 1280, height: 850 },
  });
  let page;
  try {
    page = contexte.pages()[0] ?? (await contexte.newPage());
    const lireObservation = observer?.(page);
    const attendreLeCalme = jusquaSante ? null : observerLeReseauDuCadre(page);
    const ouverture = performance.now();
    const { demarrer, creation } = await parcoursJusquAuDemarrage(page);
    const charge = await chargeMachine();
    const refusAvantDemarrage = jusquaSante ? null : await lireLesRefus(page);
    const clic = performance.now();
    await demarrer.click();
    await page.waitForFunction(
      () =>
        /application-demarree|demarrage-refuse/.test(
          globalThis.document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: BUDGET_DEMARRAGE_MS, polling: 100 },
    );
    const demarree = performance.now();
    const rapport = JSON.parse(await page.locator("#coquille-rapport").textContent());
    if (rapport.application?.demarree !== true) {
      throw new Error(`démarrage refusé : ${rapport.application?.motif ?? "sans motif"}`);
    }
    const compte = rapport.application.compte ?? rapport.application;
    const jalons = compte.decomposition;
    if (jusquaSante) {
      const dureeMs = Math.round(demarree - clic);
      const etapes = decomposer({ totalMs: dureeMs, demarreeMs: dureeMs, jalons });
      const observation = await lireObservation?.();
      const pageServie = verifierAffichage ? (await lirePageServie(page)).texte : undefined;
      return {
        charge,
        clicVersDemarrageAnnonceMs: dureeMs,
        etapes: { chargementDeRailsMs: etapes.chargementDeRailsMs },
        instantaneUtilise: compte.instantaneUtilise ?? null,
        jalons,
        santeMs: compte.santeMs ?? null,
        pageServie,
        ...observation,
      };
    }
    const { affichee, texte } = await lirePageServie(page);
    const totalMs = Math.round(affichee - clic);
    await attendreLeCalme();
    const refus = await lireLesRefus(page);
    return {
      charge,
      delaiAvantClicMs: Math.round(clic - ouverture),
      depuisCreerMonCoffreMs: Math.round(affichee - creation),
      totalMs,
      etapes: decomposer({ totalMs, demarreeMs: Math.round(demarree - clic), jalons }),
      lien: lien.releve(clic, affichee),
      instantaneUtilise: compte.instantaneUtilise ?? null,
      jalons,
      santeMs: compte.santeMs ?? null,
      pageServie: texte,
      refusAvantDemarrage,
      ...refus,
      ...((await lireObservation?.()) ?? {}),
    };
  } catch (erreur) {
    // L'écran de l'échec, publié avec les relevés : le journal seul ne dit pas où le parcours est.
    await page
      ?.screenshot({ path: `reports/mesures/echec-${Date.now()}.png`, fullPage: true })
      .catch(() => {});
    throw erreur;
  } finally {
    await contexte.close();
    rmSync(profil, { recursive: true, force: true });
  }
}

export async function ouvrirBanc({ jusquaSante = false, verifierAffichage = false } = {}) {
  const { chromium } = await import("@playwright/test");
  const { CHROMIUM_COMPLET } = await import("../playwright.e2e.config.mjs");
  const { chargeMachine } = await import("./instantane-distribue/distribution-locale.mjs");

  const lien = creerLien(DEBIT_BITS_PAR_SECONDE);
  const serveurs = [
    serveur("shell", "127.0.0.1", PORT_COQUILLE),
    serveur("app", "localhost", PORT_APPLICATION),
  ];
  const relais = [
    ["127.0.0.1", PORT_COQUILLE],
    ["localhost", PORT_APPLICATION],
  ].map(([hote, port]) => {
    const amont = `http://${AMONT}:${port + DECALAGE_AMONT}`;
    return creerRelais({ amont, lien }).listen(port, hote);
  });
  return {
    essayer: (observer) =>
      unEssai({
        lien,
        chromium,
        reglages: CHROMIUM_COMPLET,
        chargeMachine,
        observer,
        jusquaSante,
        verifierAffichage,
      }),
    async preparer() {
      await attendreLeServeur(`${COQUILLE}/index.html`);
      const temoin = await chromium.launch({ channel: CHROMIUM_COMPLET.channel });
      try {
        return `Chromium ${temoin.version()}`;
      } finally {
        await temoin.close();
      }
    },
    fermer() {
      for (const r of relais) {
        r.closeAllConnections();
        r.close();
      }
      for (const s of serveurs) s.kill();
    },
  };
}

async function principal() {
  const lire = (nom, defaut) => {
    const rang = process.argv.indexOf(nom);
    return rang === -1 ? defaut : process.argv[rang + 1];
  };
  const etiquette = lire("--etiquette", "reference");
  const sansEchauffement = process.argv.includes("--sans-echauffement");
  const nombre = Number(lire("--essais", "10"));
  if (!Number.isInteger(nombre) || nombre < 1) throw new Error("--essais : entier positif attendu");
  const banc = await ouvrirBanc();
  const rapport = {
    etiquette,
    mesureLe: new Date().toISOString(),
    revision: process.env.GITHUB_SHA ?? null,
    execution: process.env.GITHUB_RUN_ID ?? null,
    debitBitsParSeconde: DEBIT_BITS_PAR_SECONDE,
    machine: {
      processeur: cpus()[0]?.model,
      coeurs: cpus().length,
      memoireGio: Number((totalmem() / 2 ** 30).toFixed(1)),
    },
    navigateur: null,
    echauffement: null,
    essais: [],
    resume: null,
  };
  mkdirSync("reports/mesures", { recursive: true });
  const sortie = `reports/mesures/premier-demarrage-${etiquette}.json`;
  const ecrire = () => writeFileSync(sortie, `${JSON.stringify(rapport, null, 2)}\n`);
  // Écrit dès maintenant : un échec précoce publie quand même son relevé (machine, motif).
  ecrire();
  try {
    rapport.navigateur = await banc.preparer();
    if (!sansEchauffement) {
      // Un échauffement en échec interrompt la série.
      rapport.echauffement = await banc.essayer().catch((erreur) => ({ echec: erreur.message }));
      ecrire();
      process.stderr.write(`échauffement ${JSON.stringify(rapport.echauffement)}\n`);
      if (rapport.echauffement.echec !== undefined) throw new Error(rapport.echauffement.echec);
    }
    for (let essai = 1; essai <= nombre; essai += 1) {
      const mesure = await banc.essayer().catch((erreur) => ({ echec: erreur.message }));
      rapport.essais.push(mesure);
      rapport.resume = resumer(rapport.essais);
      ecrire();
      process.stderr.write(`essai ${essai} ${JSON.stringify(mesure)}\n`);
    }
  } finally {
    banc.fermer();
  }
  process.stdout.write(`${JSON.stringify(rapport.resume, null, 2)}\n`);
  if (rapport.resume.reussis < nombre) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await principal();
}
