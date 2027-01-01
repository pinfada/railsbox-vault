// SAUVEGARDER sur la coquille A, RESTAURER sur la coquille B, et Rails RELIT la mutation (#207,
// ADR 0039).
//
// ## Ce qu'il prouve, dans l'ordre où il le prouve
//
//  1. la coquille A s'ouvre par une phrase et démarre Rails. Une fois la première page servie,
//     l'utilisateur reçoit son code de récupération, le RESSAISIT — sans quoi rien ne se sauvegarde
//     (#609) —, l'application redémarre seule (#610), puis il SOUMET une note avec une pièce jointe ;
//  2. A SAUVEGARDE, DÈS l'acquittement et sans attente (#209) : l'application est arrêtée au
//     point de contrôle, l'archive est écrite dans le Worker de confiance et remise au NAVIGATEUR
//     par un téléchargement — un fichier sur l'hôte ;
//  3. la coquille B — une AUTRE origine de confiance, un autre OPFS, son propre Service Worker de
//     cadre — RESTAURE ce fichier dans son emplacement vide ;
//  4. B s'ouvre par le CODE de récupération et la version notée, par le geste existant ;
//  5. B démarre Rails SANS réinstaller, et la page servie RELIT la note saisie dans A et l'empreinte
//     de sa pièce jointe.
//
// ## Ce qu'il ne prouve PAS
//
//  - les refus (archive altérée, tronquée, emplacement occupé, coffre antérieur) : ils sont mesurés
//    sans machine virtuelle, sur trois moteurs, par `tests/browser/coquille-portabilite.spec.mjs` ;
//  - un autre moteur que Chromium, comme tous les scénarios de ce dossier.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliquerDansRails } from "./clic-rails.mjs";
import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";
import { avecTemoinDuClic } from "./temoin-du-clic.mjs";
import {
  E2E_ORIGIN_COQUILLE,
  E2E_ORIGIN_COQUILLE_APP,
  E2E_ORIGIN_COQUILLE_B,
  E2E_ORIGIN_COQUILLE_B_APP,
} from "../../playwright.e2e.config.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHEMIN_MANIFESTE = join(RACINE, "tools", "build-reference-image", "manifest.json");
const CHEMIN_DESCRIPTEUR = join(RACINE, "artifacts", "application.json");
const DOSSIER_IMAGE = join(RACINE, "artifacts", "reference-image");
const DOSSIER_RAPPORTS = join(RACINE, "reports", "e2e");

/** La PHRASE du scénario. Publique, sans valeur : elle ouvre un coffre que l'épreuve fabrique. */
const PHRASE = "une phrase de portabilite assez longue pour la calibration argon";
/** La MUTATION : ce que l'utilisateur tape dans A, et que B doit relire. */
const LIBELLE = "note saisie dans la coquille A, relue dans la coquille B";

const BUDGET_DEMARRAGE_MS = 600_000;
const BUDGET_DEVERROUILLAGE_MS = 120_000;
const BUDGET_PREMIERE_PAGE_MS = 180_000;
/** Une archive d'un demi-gibioctet : deux passes d'empreinte à l'écriture, deux à la restauration. */
const BUDGET_PORTABILITE_MS = 600_000;
/**
 * La PIÈCE JOINTE de la note : 64 Kio déterministes. La sauvegarde part DÈS l'acquittement, sans
 * attente (#209) : l'attente de 45 s qui tenait lieu de garantie est retirée, parce que la garantie
 * existe — le commit SQLite est durable (`synchronous = extra`) et la pièce est synchronisée avant la
 * réponse (ADR 0004, note du 13/09/2026).
 */
const PIECE = Buffer.from(Array.from({ length: 64 * 1024 }, (_, index) => (index * 17 + 3) % 251));
const PIECE_SHA256 = createHash("sha256").update(PIECE).digest("hex");

function raisonDIndisponibilite() {
  if (!existsSync(CHEMIN_MANIFESTE)) {
    return "manifeste de l'image absent : « npm run image:build » (puis « npm run vm:fetch »)";
  }
  const manifeste = JSON.parse(readFileSync(CHEMIN_MANIFESTE, "utf8"));
  const absents = manifeste.artifacts
    .map((artefact) => artefact.name)
    .filter((nom) => !existsSync(join(DOSSIER_IMAGE, nom)));
  if (absents.length > 0) {
    return `artefacts de l'image #5 absents (${absents.join(", ")}) : « npm run image:build »`;
  }
  if (!existsSync(CHEMIN_DESCRIPTEUR)) {
    return `descripteur applicatif absent (${CHEMIN_DESCRIPTEUR}) : « npm run image:manifest »`;
  }
  const manquantsV86 = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
  if (manquantsV86.length > 0) {
    return `artefacts v86 absents (${manquantsV86.join(", ")}) : « npm run vm:fetch »`;
  }
  return null;
}

const raison = raisonDIndisponibilite();

const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());
const pageServie = (page) =>
  page.frameLocator("#document-applicatif").frameLocator("#application-servie");

async function ouvrirLaCoquille(contexte, origine, erreurs, { vueComplete = false } = {}) {
  const page = await contexte.newPage();
  page.on("pageerror", (erreur) => erreurs.push(erreur.message));
  await page.goto(`${origine}/index.html${vueComplete ? "?vue=complete" : ""}`, {
    waitUntil: "load",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60_000 });
  return page;
}

async function attendreLEtat(page, etat, budget) {
  await expect.poll(async () => (await releve(page)).etat, { timeout: budget }).toBe(etat);
}

async function demarrerLApplication(page) {
  await page.click("#demarrer-application");
  return attendreLeDemarrage(page);
}

/** Le démarrage que la coquille joue seule après une réouverture (#610), ou celui d'un clic. */
async function attendreLeDemarrage(page) {
  await expect(page.locator("#cycle-etat")).toHaveText(
    /^cycle:(application-demarree|demarrage-refuse)/,
    { timeout: BUDGET_DEMARRAGE_MS },
  );
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree");
  return (await releve(page)).application;
}

async function attendreLaPremierePage(page) {
  await expect(pageServie(page).locator("body")).toHaveAttribute(
    "data-application-de-reference",
    "rendue",
    { timeout: BUDGET_PREMIERE_PAGE_MS },
  );
}

test("une note saisie dans la coquille A se relit dans la coquille B, restaurée depuis la sauvegarde de A", async ({
  context,
  chronologie: chronologieDatee,
}, testInfo) => {
  exigerLesPrealables(raison, "portabilite-coquille.spec.mjs");
  test.setTimeout(2_400_000);
  const depart = Date.now();
  const mesures = {};
  const erreurs = [];
  /** Ce qui s'est passé, dans l'ordre, horodaté : le rapport du run le montre. */
  const chronologie = [];
  // Chaque étape est ÉCRITE AVANT d'être jouée (revue de la PR #211, constat 6) : le relevé de fin
  // n'existe que pour un scénario vert, et le seul rouge de #209 — un boot de A resté
  // « demarrage-en-cours » 600 s — n'a laissé que l'étape « ouverture ». La fixture de chronologie
  // (#165) réécrit son fichier à chaque étape ; un rouge s'y arrête là où il s'est arrêté.
  const noter = (evenement, detail = {}) => {
    chronologie.push({
      a: new Date().toISOString(),
      depuisLeDebutMs: Date.now() - depart,
      evenement,
      ...detail,
    });
    chronologieDatee.etape(evenement, detail);
  };

  // --- 1. A : ouvrir, démarrer, recevoir la feuille, ÉCRIRE -------------------------------------
  noter("coquille-a-ouverte");
  const a = await ouvrirLaCoquille(context, E2E_ORIGIN_COQUILLE, erreurs);
  expect((await releve(a)).origineApplicative).toBe(E2E_ORIGIN_COQUILLE_APP);
  await a.getByRole("button", { name: "Commencer", exact: true }).click();
  await a.fill("#saisie-phrase", PHRASE);
  noter("a-ouverture-par-phrase");
  await a.click("#ouvrir-par-phrase");
  await attendreLEtat(a, "ouvert", BUDGET_DEVERROUILLAGE_MS);
  noter("a-demarrage-demande");
  const demarrageA = await demarrerLApplication(a);
  expect(demarrageA.installation.installee).toBe(true);
  mesures.bootAMs = demarrageA.bootMs;
  noter("a-premiere-page-attendue", { bootMs: demarrageA.bootMs });
  await attendreLaPremierePage(a);
  noter("a-feuille-de-recuperation");
  await a
    .getByRole("button", { name: "Enregistrer mon code de récupération", exact: true })
    .click();
  await a.getByRole("button", { name: "Afficher mon code de récupération", exact: true }).click();
  await expect(a.locator("#feuille-code")).not.toBeEmpty({ timeout: 60_000 });
  const code = (await a.locator("#feuille-code").textContent()).trim();
  const version = (await a.locator("#feuille-version").textContent()).match(/\d+/)[0];
  // Le code se vérifie AVANT la note (#609) : la sauvegarde peut alors suivre l'acquittement (#209).
  noter("a-code-ressaisi");
  await a.getByRole("button", { name: "J'ai recopié mon code", exact: true }).click();
  await expect(a.locator("#parcours-progression-etat")).toHaveText("progression:ecrite");
  const recharge = a.waitForEvent("load", { timeout: BUDGET_DEVERROUILLAGE_MS });
  await a.getByRole("button", { name: "Verrouiller mon coffre", exact: true }).click();
  await recharge;
  const champ = a.getByLabel("Code de récupération", { exact: true });
  await expect(champ).toBeVisible({ timeout: BUDGET_DEVERROUILLAGE_MS });
  await champ.fill(code);
  await a.getByRole("button", { name: "Ouvrir mon coffre avec le code", exact: true }).click();
  await attendreLEtat(a, "ouvert", BUDGET_DEVERROUILLAGE_MS);
  noter("a-redemarrage-sans-clic");
  const repriseA = await attendreLeDemarrage(a);
  expect(repriseA.installation.installee, "le coffre garde son application").toBe(false);
  await attendreLaPremierePage(a);
  // Le menu « Coffre » est ouvert, et le geste prêt, avant la mutation à sauvegarder.
  await a.locator("#menu-du-coffre > summary").click();
  const sauvegarder = a.locator("#gestes-du-panneau #sauvegarder-le-coffre");
  await expect(sauvegarder).toBeVisible();
  await expect(sauvegarder).toBeEnabled();

  const servieA = pageServie(a);
  noter("a-note-et-piece-soumises");
  await servieA.locator("#libelle").fill(LIBELLE);
  await servieA
    .locator("#piece")
    .setInputFiles({ name: "piece-a.bin", mimeType: "application/octet-stream", buffer: PIECE });
  await servieA.locator("#enregistrer").click();
  await expect(servieA.locator("#libelle-note")).toHaveText(LIBELLE, { timeout: 120_000 });
  await expect(servieA.locator("#piece-note")).toHaveAttribute("data-piece-sha256", PIECE_SHA256);
  const identifiant = (await servieA.locator("#identifiant-note").textContent()).trim();
  expect(identifiant).toMatch(/^[0-9a-f-]{36}$/);
  noter("note-acquittee-par-rails", { identifiant });

  // --- 2. A : SAUVEGARDER DÈS l'acquittement, au point de contrôle, vers un fichier de l'hôte ------
  //
  // Aucune attente entre l'acquittement et le geste (#209) : c'est la propriété que ce scénario
  // prouve, et la chronologie le montre — `note-acquittee-par-rails` puis `sauvegarde-demandee`.
  noter("sauvegarde-demandee");
  const departSauvegarde = Date.now();
  const telechargement = a.waitForEvent("download", { timeout: BUDGET_PORTABILITE_MS });
  await sauvegarder.click();
  const fichier = await telechargement;
  await expect(a.locator("#portabilite-etat")).toContainText("portabilite:sauvegarde-prete", {
    timeout: BUDGET_PORTABILITE_MS,
  });
  const chemin = testInfo.outputPath("coffre-a.rbvault");
  await fichier.saveAs(chemin);
  mesures.sauvegardeMs = Date.now() - departSauvegarde;
  noter("sauvegarde-prete");
  const sauvegarde = (await releve(a)).portabilite.sauvegarde;
  expect(sauvegarde.applicationArretee, "le point de contrôle arrête l'application").toBe(true);
  expect(sauvegarde.coherence.kind).toBe("handle-exclusif");
  expect(sauvegarde.recuperationEmportee).toBe(true);
  expect(statSync(chemin).size).toBe(sauvegarde.taille);
  await a.close();

  // --- 3. B : une AUTRE origine, RESTAURER dans l'emplacement vide --------------------------------
  noter("coquille-b-ouverte");
  const b = await ouvrirLaCoquille(context, E2E_ORIGIN_COQUILLE_B, erreurs, { vueComplete: true });
  expect((await releve(b)).origineApplicative).toBe(E2E_ORIGIN_COQUILLE_B_APP);
  expect((await releve(b)).etat).toBe("verrouille");
  noter("restauration-demandee");
  const departRestauration = Date.now();
  await b.setInputFiles("#archive-a-restaurer", chemin);
  await b.click("#restaurer-le-coffre");
  await expect(b.locator("#portabilite-etat")).toContainText("portabilite:restauree", {
    timeout: BUDGET_PORTABILITE_MS,
  });
  mesures.restaurationMs = Date.now() - departRestauration;
  noter("restauree-sur-b");
  const restauration = (await releve(b)).portabilite.restauration;
  expect(restauration.empreinte).toBe(sauvegarde.empreinte);
  expect(restauration.empreinteRelue).toBe(sauvegarde.empreinte);

  // --- 4. B : ouvrir par le CODE et la version notée ---------------------------------------------
  noter("b-ouverture-par-code");
  await b.fill("#ancre-version", version);
  await b.fill("#saisie-code", code);
  await b.click("#ouvrir-par-code");
  await attendreLEtat(b, "ouvert", BUDGET_DEVERROUILLAGE_MS);

  // --- 5. B : Rails démarre SANS réinstaller, et relit la note ------------------------------------
  noter("b-demarrage-demande");
  const demarrageB = await demarrerLApplication(b);
  expect(demarrageB.installation.installee, "le disque restauré n'est pas réinstallé").toBe(false);
  mesures.bootBMs = demarrageB.bootMs;
  noter("b-premiere-page-attendue", { bootMs: demarrageB.bootMs });
  await attendreLaPremierePage(b);
  noter("b-relecture-de-la-note");
  await expect(
    pageServie(b).locator(`[data-note="${identifiant}"]`),
    "la note saisie dans A n'a pas été relue dans B",
  ).toHaveText(LIBELLE, { timeout: 120_000 });
  // La PIÈCE aussi : Rails la relit depuis le disque restauré, et son empreinte est celle de A.
  // #500 : le clic a été manqué en amont de Rails, aucune requête de détail n'est partie. Cause très
  // probable, non observée directement : en vue complète le cadre est sous le pli, et le clic part avant
  // l'image du défilement (mécanisme possible démontré par `coquille-clic-apres-defilement.spec.mjs`).
  await avecTemoinDuClic(
    b,
    async () => {
      const lien = pageServie(b).locator(`[data-note="${identifiant}"]`);
      await cliquerDansRails(b, lien, "GET", `/notes/${identifiant}`);
      await expect(
        pageServie(b).locator("#piece-note"),
        "la pièce jointe de la note saisie dans A n'a pas été relue dans B",
      ).toHaveAttribute("data-piece-sha256", PIECE_SHA256, { timeout: 120_000 });
    },
    (constat) => noter("b-detail-absent", constat),
  );
  noter("note-et-piece-relues-dans-b");
  expect(erreurs, "aucune erreur de page").toEqual([]);

  mesures.totalMs = Date.now() - depart;
  mkdirSync(DOSSIER_RAPPORTS, { recursive: true });
  const rapport = {
    mesureLe: new Date().toISOString(),
    note: { identifiant, libelle: LIBELLE },
    sauvegarde,
    restauration,
    mesures,
    chronologie,
  };
  writeFileSync(
    join(DOSSIER_RAPPORTS, "portabilite-coquille.json"),
    `${JSON.stringify(rapport, null, 2)}\n`,
    "utf8",
  );
  await testInfo.attach("portabilite-coquille.json", {
    body: JSON.stringify(rapport, null, 2),
    contentType: "application/json",
  });
});
