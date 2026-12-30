import { setTimeout as attendre } from "node:timers/promises";

import { expect, test } from "../support/test.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { cliquerDansRails } from "../e2e/clic-rails.mjs";
import { avecTemoinDuClic } from "../e2e/temoin-du-clic.mjs";
import { monterLeRetourDuParcours } from "./support-clic-panneau.mjs";

// L'ordre fautif de #500, sans VM : le cadre de Rails est sous le pli de la coquille, Playwright la
// fait défiler puis clique AVANT l'image qui montre le défilement. Le compositeur est piloté : une
// image tous les quarts de seconde, si bien que l'ordre ne dépend pas de la charge de la machine.
test.use({
  launchOptions: { args: ["--run-all-compositor-stages-before-draw", "--site-per-process"] },
});
test.skip(
  ({ browserName, headless }) =>
    browserName !== "chromium" || process.platform !== "linux" || !headless,
  "Le contrôle des images du compositeur est disponible dans Chromium headless sous Linux",
);

const ENTRE_DEUX_IMAGES_MS = 250;
const DOCUMENT = new URL("/document-applicatif.html", APP_ORIGIN).href;
const LISTE = new URL("/notes", APP_ORIGIN).href;
const DETAIL = new URL("/notes/500", APP_ORIGIN).href;

/** Une page au compositeur piloté, et les deux cadres emboîtés de l'application. */
async function preparer(browser, context, page) {
  const servir = (url, body) =>
    context.route(url, (route) => route.fulfill({ contentType: "text/html", body }));
  await servir(
    DOCUMENT,
    `<iframe id="application-servie" src="${LISTE}" style="width:100%;height:560px"></iframe>`,
  );
  await servir(
    LISTE,
    `<div style="height:900px">Notes</div><a data-note="500" href="/notes/500">note relue</a>`,
  );
  await servir(DETAIL, `<p id="piece-note">pièce</p>`);

  const session = await context.newCDPSession(page);
  const { targetInfo } = await session.send("Target.getTargetInfo");
  await session.detach();
  const navigateur = await browser.newBrowserCDPSession();
  const ouverte = context.waitForEvent("page");
  await navigateur.send("Target.createTarget", {
    url: "about:blank",
    browserContextId: targetInfo.browserContextId,
    enableBeginFrameControl: true,
  });
  await navigateur.detach();
  const coquille = await ouverte;
  const servie = coquille.frameLocator("#document-applicatif").frameLocator("#application-servie");
  return { coquille, servie, lien: servie.locator('[data-note="500"]') };
}

/** Joue le geste juste après une image ; la suivante ne vient qu'un quart de seconde plus tard. */
async function auRalenti(context, coquille, geste) {
  const compositeur = await context.newCDPSession(coquille);
  const image = () => compositeur.send("HeadlessExperimental.beginFrame");
  for (let n = 0; n < 4; n++) await image();
  let actif = true;
  const horloge = (async () => {
    while (actif) {
      await attendre(ENTRE_DEUX_IMAGES_MS);
      await image();
    }
  })();
  try {
    return await geste();
  } finally {
    actif = false;
    await horloge;
  }
}

/**
 * Défiler puis cliquer dans la foulée, l'ordre relevé dans la trace de #500 (appui 27 ms après le
 * défilement, image après le clic). `force` retire seulement l'attente de stabilité, qui se cale sur
 * une image : c'est elle qui, d'ordinaire, laisse le défilement entrer dans l'image en cours.
 */
const cliquerSansAttendreLImage = (lien) => lien.click({ force: true });

async function ouvrirEnVueComplete(coquille, lien) {
  await coquille.goto(`${SHELL_ORIGIN}/index.html?vue=complete`);
  await expect(coquille.locator("html")).toHaveAttribute("data-coquille", "prete");
  await expect(lien).toHaveCount(1);
}

test("#500 : un clic parti avant l'image du défilement tombe dans la coquille, et le témoin le dit", async ({
  browser,
  context,
  page,
}) => {
  const { coquille, servie, lien } = await preparer(browser, context, page);
  await ouvrirEnVueComplete(coquille, lien);
  let constat = null;
  // Playwright dit ce clic accompli : seule la page attendue manque.
  const geste = auRalenti(context, coquille, () =>
    avecTemoinDuClic(
      coquille,
      async () => {
        await cliquerSansAttendreLImage(lien);
        await expect(servie.locator("#piece-note")).toBeVisible({ timeout: 1_500 });
      },
      (releve) => (constat = releve),
    ),
  );
  await expect(geste).rejects.toThrow(/piece-note/);
  const gestes = Object.fromEntries(constat.cadres.map(({ url, gestes }) => [url, gestes]));
  expect(gestes[coquille.url()]).toEqual([
    { type: "pointerdown", cible: "document-applicatif" },
    { type: "click", cible: "document-applicatif" },
  ]);
  expect(gestes[LISTE]).toEqual([]);
  expect(constat.requetes).toEqual([]);
  expect(constat.relais).toHaveProperty("relais");
});

test("#500 : attendre la composition livre le même clic unique au lien de Rails", async ({
  browser,
  context,
  page,
}) => {
  const { coquille, servie, lien } = await preparer(browser, context, page);
  await ouvrirEnVueComplete(coquille, lien);
  await auRalenti(context, coquille, async () => {
    await cliquerDansRails(coquille, lien, "GET", "/notes/500");
    await expect(servie.locator("#piece-note")).toBeVisible();
  });
});

test("#500 : dans la vue guidée la coquille ne défile pas, et le même geste atteint Rails", async ({
  browser,
  context,
  page,
}) => {
  const { coquille, servie, lien } = await preparer(browser, context, page);
  await monterLeRetourDuParcours(coquille, `${SHELL_ORIGIN}/index.html`, DOCUMENT);
  await expect(lien).toHaveCount(1);
  await auRalenti(context, coquille, async () => {
    await cliquerSansAttendreLImage(lien);
    await expect(servie.locator("#piece-note")).toBeVisible();
  });
  expect(await coquille.evaluate(() => scrollY)).toBe(0);
});
