import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium, expect, test as base } from "@playwright/test";
// Sur Windows, un chemin de profil long empeche l'installation du Service Worker.
// Un repertoire temporaire court garde un vrai profil persistant sur disque.
const test = base.extend({
  context: async ({ browserName }, utiliser) => {
    if (browserName !== "chromium") throw new Error("Ce test exige Chromium.");
    const dossier = await mkdtemp(join(tmpdir(), "vg-"));
    const context = await chromium.launchPersistentContext(dossier, { headless: true });
    try {
      await utiliser(context);
    } finally {
      await context.close();
      await rm(dossier, { recursive: true, force: true });
    }
  },
});
import {
  E2E_HOST,
  E2E_HOST_B,
  E2E_ORIGIN_PUBLIEE,
  E2E_ORIGIN_PUBLIEE_APP,
  E2E_PUBLIE_PORT,
  E2E_PUBLIE_APP_PORT,
} from "../../playwright.e2e.config.mjs";
import { demarrer } from "../../tools/publier-servir.mjs";

const image = process.env.VAULT_IMAGE_GIT;
const sortie = resolve("artifacts/publication-e2e-git");

test("la distribution Git publiee demarre une application Rails", async ({ context }) => {
  test.skip(!image, "VAULT_IMAGE_GIT doit designer une image fabriquee.");
  test.setTimeout(1_200_000);
  execFileSync(
    process.execPath,
    [
      "tools/publier.mjs",
      "--sortie",
      sortie,
      "--origine-coquille",
      E2E_ORIGIN_PUBLIEE,
      "--origine-application",
      E2E_ORIGIN_PUBLIEE_APP,
      "--sequence",
      "1",
      "--avec-image",
      "--racine-image",
      image,
    ],
    { stdio: "pipe" },
  );
  const coquille = await demarrer({
    arbre: join(sortie, "coquille"),
    host: E2E_HOST,
    port: E2E_PUBLIE_PORT,
    retires: [],
  });
  const application = await demarrer({
    arbre: join(sortie, "application"),
    host: E2E_HOST_B,
    port: E2E_PUBLIE_APP_PORT,
    retires: [],
  });
  try {
    const page = await context.newPage();
    await page.goto(`${E2E_ORIGIN_PUBLIEE}/index.html?vue=complete`, { waitUntil: "load" });
    await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", {
      timeout: 60_000,
    });
    await page.fill(
      "#saisie-phrase",
      "une phrase de publication assez longue pour la calibration argon",
    );
    await page.click("#ouvrir-par-phrase");
    await expect
      .poll(async () => JSON.parse(await page.locator("#coquille-rapport").textContent()).etat, {
        timeout: 120_000,
      })
      .toBe("ouvert");
    await page.click("#demarrer-application");
    await expect(page.locator("#cycle-etat")).toHaveText(
      /^cycle:(application-demarree|demarrage-refuse)/,
      {
        timeout: 600_000,
      },
    );
    expect(await page.locator("#cycle-etat").textContent()).toBe("cycle:application-demarree");
    await expect(
      page.frameLocator("#document-applicatif").frameLocator("#application-servie").locator("body"),
    ).toHaveAttribute("data-application-de-reference", "rendue", { timeout: 300_000 });
  } finally {
    await Promise.all([coquille.arreter(), application.arreter()]);
  }
});
