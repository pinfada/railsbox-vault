// L'ADRESSE APPLICATIVE NE RÉPOND PAS (#640) : la personne le sait AVANT de démarrer, jamais par un cadre vide.
//
// Chaque épreuve sert ses deux origines sous les en-têtes de production, et ARRÊTE pour de vrai celle de
// l'application : les connexions sont refusées, ou la réponse tarde. Rien n'est écrit dans la page à la
// main. Que Rails réponde derrière un cadre masqué est éprouvé par `tests/e2e/hors-ligne.spec.mjs`.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  DELAI_APRES_CHARGEMENT_MS,
  DELAI_SANS_CHARGEMENT_MS,
} from "../../public/coquille/presence-du-courtier.mjs";
import { MESSAGES } from "../../src/coquille/textes-du-parcours.mjs";
import { demarrer } from "../../tools/publier-servir.mjs";
import { servirLApplication } from "../support/application-installable.mjs";
import { expect, test } from "../support/test.mjs";

const RACINE = resolve(import.meta.dirname, "..", "..");
const PHRASE = "une phrase de coupure assez longue pour la calibration";
const DELAI = 30_000;
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const avis = (page) => page.locator("#cadre-injoignable");
const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

let sortie;
let coquille;
let application;
let adresse;

const servirLApplicative = (ouvrir) =>
  demarrer({
    arbre: join(sortie, "application"),
    host: "localhost",
    port: adresse.port,
    retires: [],
    ouvrir,
  });

test.beforeAll(({ browserName }) => {
  const port = { chromium: 4393, firefox: 4395, webkit: 4397 }[browserName];
  adresse = { port: port + 1, coquille: `http://127.0.0.1:${port}`, portCoquille: port };
  mkdirSync(join(RACINE, "artifacts"), { recursive: true });
  sortie = mkdtempSync(join(RACINE, "artifacts", "publication-injoignable-"));
  execFileSync(
    process.execPath,
    [
      "tools/publier.mjs",
      ...["--sortie", sortie, "--tolerer-incomplet", "--sequence", "1"],
      ...["--origine-coquille", adresse.coquille],
      ...["--origine-application", `http://localhost:${adresse.port}`],
    ],
    { cwd: RACINE, stdio: "pipe" },
  );
});
test.afterAll(() => rmSync(sortie, { recursive: true, force: true }));

test.beforeEach(async () => {
  test.setTimeout(150_000);
  coquille = await demarrer({
    arbre: join(sortie, "coquille"),
    host: "127.0.0.1",
    port: adresse.portCoquille,
    retires: [],
  });
  application = await servirLApplicative();
});
test.afterEach(async () => {
  await Promise.all([coquille?.arreter(), application?.arreter()]);
});

/** Compte les démarrages commencés par CE document, sans rien y écrire. */
const compterLesDemarrages = (page) =>
  page.addInitScript(() => {
    globalThis.__demarrages = 0;
    document.addEventListener("DOMContentLoaded", () => {
      const ligne = document.querySelector("#cycle-etat");
      new MutationObserver(() => {
        if (ligne.textContent === "cycle:demarrage-en-cours") globalThis.__demarrages += 1;
      }).observe(ligne, { childList: true, characterData: true, subtree: true });
    });
  });
const demarrages = (page) => page.evaluate(() => globalThis.__demarrages);

const attendreLeCourtier = (page, etat, timeout = DELAI) =>
  expect.poll(async () => (await releve(page)).courtier, { timeout }).toBe(etat);

async function creerUnCoffre(page) {
  // À la première visite, la réserve s'installe puis la page se recharge d'elle-même.
  await page.goto(`${adresse.coquille}/`, { waitUntil: "commit" });
  await bouton(page, "Commencer").click({ timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await attendreLeCourtier(page, "present");
}

async function ouvrir(page) {
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE, { timeout: DELAI });
  await bouton(page, "Ouvrir mon coffre").click();
  await expect(page.getByText(MESSAGES.coffreOuvert, { exact: true })).toBeVisible({
    timeout: DELAI,
  });
}

async function exigerLAvis(page, timeout) {
  await expect(avis(page)).toBeVisible({ timeout });
  await expect(avis(page)).toContainText(MESSAGES.cadreInjoignable);
  await expect(page.locator("#cadre-applicatif")).toBeHidden();
  await expect(bouton(page, "Démarrer l'application")).toBeHidden();
  await expect(page.getByText("L'application est démarrée")).toHaveCount(0);
}

test("adresse applicative arrêtée : l'avis précède l'ouverture, rien ne démarre, et « Recharger la page » suffit au retour", async ({
  page,
  browserName,
}, testInfo) => {
  if (browserName === "chromium") await servirLApplication(page.context());
  await compterLesDemarrages(page);
  await creerUnCoffre(page);
  if (browserName === "chromium") {
    // L'application est INSTALLÉE : sans la garde, la réouverture la redémarrerait seule (#610).
    await bouton(page, "Démarrer l'application").click();
    await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, {
      timeout: DELAI,
    });
  }
  await application.arreter();
  await page.reload();
  // Chromium charge une page d'erreur ; Firefox n'annonce rien : là, seul le délai long conclut.
  const borne = browserName === "firefox" ? DELAI_SANS_CHARGEMENT_MS : DELAI_APRES_CHARGEMENT_MS;
  await exigerLAvis(page, borne + 10_000);
  await expect(page.getByLabel("Votre phrase", { exact: true })).toBeVisible();
  await ouvrir(page);
  await exigerLAvis(page, DELAI);
  await page.screenshot({ path: testInfo.outputPath("avant-demarrage.png") });
  await page.waitForTimeout(2_000);
  expect(await demarrages(page), "aucun démarrage pour rien").toBe(0);

  // Encore coupé : le geste ramène au même avis, le coffre toujours là.
  await bouton(page, "Recharger la page").click();
  await exigerLAvis(page, borne + 10_000);

  application = await servirLApplicative();
  await bouton(page, "Recharger la page").click();
  await attendreLeCourtier(page, "present");
  await expect(avis(page)).toBeHidden();
  await ouvrir(page);
  if (browserName === "chromium") {
    await expect.poll(() => demarrages(page), { timeout: DELAI }).toBe(1);
  }
});

test("coupure PENDANT l'usage : aucun avis, et le cadre garde son document", async ({ page }) => {
  await creerUnCoffre(page);
  await application.arreter();
  await page.waitForTimeout(DELAI_APRES_CHARGEMENT_MS + 2_000);
  expect((await releve(page)).courtier).toBe("present");
  await expect(avis(page)).toBeHidden();
  const cadre = page.locator("#document-applicatif").contentFrame();
  await expect(cadre.locator("html")).toHaveAttribute("data-document-applicatif", "servi");
});

test("adresse encore muette : aucun démarrage offert avant sa réponse, et le clavier garde sa place", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "« Démarrer » n'est offert que sous Chromium (ADR 0038)");
  await creerUnCoffre(page);
  await application.arreter();
  let repondre;
  const retenue = new Promise((liberer) => (repondre = liberer));
  application = await servirLApplicative(async (chemin) => {
    await retenue;
    return open(chemin);
  });
  await page.reload();
  await ouvrir(page);
  await expect(page.getByText(MESSAGES.attendu(MESSAGES.attenduAvantLeCadre))).toBeVisible();
  await expect(bouton(page, "Démarrer l'application")).toBeHidden();
  expect((await releve(page)).courtier).toBe("attendu");
  await expect(avis(page)).toBeHidden();
  await expect(page.locator("#parcours-titre")).toBeFocused();
  repondre();
  await expect(bouton(page, "Démarrer l'application")).toBeVisible({ timeout: DELAI });
  await expect(page.locator("#parcours-titre")).toBeFocused();
  await expect(page.getByText(MESSAGES.attenduAvantLeCadre)).toHaveCount(0);
});

test("réseau lent : l'application attend son cadre, sans avis, puis redémarre seule", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "l'application ne démarre que sous Chromium (ADR 0038)");
  await servirLApplication(page.context());
  await compterLesDemarrages(page);
  await creerUnCoffre(page);
  await bouton(page, "Démarrer l'application").click();
  await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, {
    timeout: DELAI,
  });
  await application.arreter();
  // L'adresse ACCEPTE la connexion et tarde à répondre : lent n'est pas absent.
  let repondre;
  const retenue = new Promise((liberer) => (repondre = liberer));
  application = await servirLApplicative(async (chemin) => {
    await retenue;
    return open(chemin);
  });
  await page.reload();
  await ouvrir(page);
  await page.waitForTimeout(DELAI_APRES_CHARGEMENT_MS + 2_000);
  expect((await releve(page)).courtier).toBe("attendu");
  await expect(avis(page)).toBeHidden();
  expect(await demarrages(page), "le départ attend le cadre").toBe(0);
  repondre();
  await attendreLeCourtier(page, "present");
  await expect.poll(() => demarrages(page), { timeout: DELAI }).toBe(1);
  await expect(avis(page)).toBeHidden();
});
