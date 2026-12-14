import { createHash } from "node:crypto";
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

const PEM =
  "-----BEGIN CERTIFICATE-----\nTEMOIN_PRIVE_VAULT_423\n" +
  "x".repeat(3990) +
  "\n-----END CERTIFICATE-----\n";
const NOM_CERTIFICAT = "CERTIFICAT_TRANSPORT";
const LIBELLE_CERTIFICAT = "Certificat du service";

async function surveillerLaSerie(context, page) {
  const etat = { observee: false, fuite: false };
  page.on("console", (message) => {
    if (message.text() === "vault-e2e-serie-observee") etat.observee = true;
    if (message.text() === "vault-e2e-fuite-serie") etat.fuite = true;
  });
  const trame = Buffer.from(JSON.stringify([NOM_CERTIFICAT, Buffer.from(PEM).toString("base64")]))
    .toString("base64")
    .slice(0, 96);
  await context.route("**/src/vm/reference-guest-session.mjs", async (route) => {
    const reponse = await route.fetch();
    const code = await reponse.text();
    const cible =
      "const fragment = filtrer(decoder.decode(new Uint8Array([byte]), { stream: true }));";
    expect(code).toContain(cible);
    // La sonde s'exécute avant le filtrage et ne publie qu'un verdict.
    const observe = code.replace(
      cible,
      `
      const brut = decoder.decode(new Uint8Array([byte]), { stream: true });
      if (!globalThis.auditSerieObservee) console.info("vault-e2e-serie-observee");
      globalThis.auditSerieObservee = true;
      globalThis.auditSerieFin = ((globalThis.auditSerieFin ?? "") + brut).slice(-128);
      const fin = globalThis.auditSerieFin;
      if (fin.includes("TEMOIN_PRIVE_VAULT_423") || fin.includes(${JSON.stringify(trame)})) {
        console.info("vault-e2e-fuite-serie");
      }
      const fragment = filtrer(brut);`,
    );
    await route.fulfill({ response: reponse, body: observe });
  });
  return etat;
}

test("cinq paramètres fournis franchissent le vrai guest série sans écho ni journal", async ({
  context,
}) => {
  const raison = prealables();
  exigerLesPrealables(raison, "parametres-applicatifs.spec.mjs");
  test.skip(raison !== null, raison ?? "");
  test.setTimeout(900_000);

  const descripteur = JSON.parse(readFileSync(CHEMIN, "utf8"));
  const declarations = [{ nom: NOM_CERTIFICAT, mode: "fourni", libelle: LIBELLE_CERTIFICAT }];
  for (let index = 1; index <= 4; index++) {
    declarations.push({
      nom: `CERTIFICAT_BIS_${index}`,
      mode: "fourni",
      libelle: `Certificat annexe ${index}`,
    });
  }
  await context.route("**/artifacts/application.json", (route) =>
    route.fulfill({ json: { ...descripteur, parametres: declarations } }),
  );
  const page = await context.newPage();
  const serie = await surveillerLaSerie(context, page);
  await ouvrirCoquille(page, E2E_ORIGIN_COQUILLE);
  await deverrouiller(page);
  await page.click("#demarrer-application");
  const dialogue = page.getByRole("dialog", { name: "Configurer l’application" });
  await expect(dialogue).toBeVisible({ timeout: DELAI_BOOT });
  await dialogue.getByLabel(LIBELLE_CERTIFICAT, { exact: true }).fill(PEM);
  for (let index = 1; index <= 4; index++) {
    await dialogue.getByLabel(`Certificat annexe ${index}`, { exact: true }).fill("a".repeat(4096));
  }
  await dialogue.getByRole("button", { name: "Continuer" }).click();
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree", {
    timeout: DELAI_BOOT,
  });
  const temoin = page
    .frameLocator("#document-applicatif")
    .frameLocator("#application-servie")
    .locator("#empreinte-certificat");
  await expect(temoin).toHaveText(createHash("sha256").update(PEM).digest("hex"), {
    timeout: DELAI_BOOT,
  });
  const application = (await rapport(page)).application;
  expect(application.instantane?.distribue).toBe(true);
  expect(application.instantaneUtilise).toBe(true);
  expect(serie).toEqual({ observee: true, fuite: false });
});
