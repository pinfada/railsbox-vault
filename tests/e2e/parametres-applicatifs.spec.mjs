import { existsSync, readFileSync } from "node:fs";
import { E2E_ORIGIN_COQUILLE, E2E_ORIGIN_COQUILLE_B } from "../../playwright.e2e.config.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";
import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";

const CHEMIN = new URL("../../artifacts/application.json", import.meta.url);
const PHRASE = "phrase du coffre de test pour les paramètres applicatifs";
const DELAI_BOOT = 600_000;
const rapport = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

function prealables() {
  if (!existsSync(CHEMIN)) return "construire le paquet v4 du témoin Upkeep";
  const descripteur = JSON.parse(readFileSync(CHEMIN, "utf8"));
  if (
    !descripteur.parametres?.some(({ nom, mode }) => nom === "UPKEEP_PASSWORD" && mode === "genere")
  )
    return "servir le paquet v4 qui déclare UPKEEP_PASSWORD";
  if (!descripteur.instantane) return "fabriquer l’instantané distribué du paquet v4";
  if (artefactsV86Absents(["libv86.mjs", "v86.wasm"]).length) return "npm run vm:fetch";
  return null;
}

async function ouvrirCoquille(page, origine) {
  await page.goto(origine + "/index.html?vue=complete");
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60_000 });
}

async function deverrouiller(page, code = null, version = null) {
  if (code === null) {
    await page.fill("#saisie-phrase", PHRASE);
    await page.click("#ouvrir-par-phrase");
  } else {
    await page.fill("#ancre-version", version);
    await page.fill("#saisie-code", code);
    await page.click("#ouvrir-par-code");
  }
  await expect.poll(async () => (await rapport(page)).etat, { timeout: 120_000 }).toBe("ouvert");
}

async function lireEmpreinte(page, distribue) {
  // Le témoin a lu ENV au chargement de Rails. Il ne publie que le condensat de la valeur.
  await page.evaluate(() => {
    const ouvre = HTMLDialogElement.prototype.showModal;
    document.documentElement.dataset.dialogueParametres = "non";
    HTMLDialogElement.prototype.showModal = function () {
      if (this.getAttribute("aria-labelledby") === "titre-parametres-applicatifs")
        document.documentElement.dataset.dialogueParametres = "oui";
      return ouvre.call(this);
    };
  });
  const debut = performance.now();
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    /^cycle:(application-demarree|demarrage-refuse)/,
    { timeout: DELAI_BOOT },
  );
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree");
  const application = (await rapport(page)).application;
  expect(application.repliDistribue, "la reprise publique n'a déclenché aucun repli").toBeNull();
  expect(application.instantane?.distribue === true && application.instantaneUtilise).toBe(
    distribue,
  );
  expect(application.counts["flush-ack"]).toBeGreaterThan(0);
  const temoin = page
    .frameLocator("#document-applicatif")
    .frameLocator("#application-servie")
    .locator("#empreinte-upkeep");
  await expect(temoin).toHaveText(/^[0-9a-f]{64}$/, { timeout: DELAI_BOOT });
  await expect(page.locator("html")).toHaveAttribute("data-dialogue-parametres", "non");
  console.log(
    `[paramètres] ${distribue ? "reprise distribuée" : "boot à froid"} : ${Math.round(performance.now() - debut)} ms jusqu'au témoin Rails, dont ${Math.round(application.bootMs)} ms depuis le lancement de la VM`,
  );
  return (await temoin.textContent()).trim();
}

test("UPKEEP_PASSWORD survit à la reprise publique, au verrouillage et à la restauration OPFS", async ({
  context,
}, testInfo) => {
  const raison = prealables();
  exigerLesPrealables(raison, "parametres-applicatifs.spec.mjs");
  test.skip(raison !== null, raison ?? "");
  test.setTimeout(2_100_000);

  const a = await context.newPage();
  await ouvrirCoquille(a, E2E_ORIGIN_COQUILLE);
  await deverrouiller(a);
  await a.click("#creer-recuperation");
  await expect(a.locator("#feuille-code")).not.toBeEmpty({ timeout: 60_000 });
  const code = (await a.locator("#feuille-code").textContent()).trim();
  const version = (await a.locator("#feuille-version").textContent()).match(/\d+/)[0];
  const initiale = await lireEmpreinte(a, true);

  const recharge = a.waitForEvent("load", { timeout: 60_000 });
  await a.click("#verrouiller-le-coffre");
  await recharge;
  await expect(a.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: 60_000 });
  await deverrouiller(a, code, version);
  expect(await lireEmpreinte(a, false)).toBe(initiale);

  const telechargement = a.waitForEvent("download", { timeout: DELAI_BOOT });
  await a.click("#sauvegarder-le-coffre");
  const archive = testInfo.outputPath("coffre-parametres.vault");
  await (await telechargement).saveAs(archive);
  await a.close();

  const b = await context.newPage();
  await ouvrirCoquille(b, E2E_ORIGIN_COQUILLE_B);
  await b.setInputFiles("#archive-a-restaurer", archive);
  await b.click("#restaurer-le-coffre");
  await expect(b.locator("#portabilite-etat")).toContainText("portabilite:restauree", {
    timeout: DELAI_BOOT,
  });
  await deverrouiller(b, code, version);
  expect(await lireEmpreinte(b, false)).toBe(initiale);
  expect((await rapport(b)).application.installation.installee).toBe(false);
});
