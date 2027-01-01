import { setTimeout as attendre } from "node:timers/promises";

import { expect, test } from "../support/test.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { cliquerDansRails } from "../e2e/clic-rails.mjs";
import { avecTemoinDuClic } from "../e2e/temoin-du-clic.mjs";
import { poserUnCoffreVerrouille } from "../support/coffre-pose.mjs";
import { monterLeRetourDuParcours } from "./support-clic-panneau.mjs";

// Le mécanisme POSSIBLE de #500, sans VM ni restauration : le cadre de Rails est sous le pli de la
// coquille, qui défile puis reçoit le clic AVANT l'image qui montre le défilement. C'est la cause très
// probable de l'échec de CI, non observée directement : sa trace ne dit ni la cible du clic, ni si
// cette image manquait. Le compositeur est piloté : une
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
 * Défiler puis cliquer dans la foulée. La trace de #500 montre l'action de clic 27 ms après le
 * défilement et aucune image ENREGISTRÉE entre les deux, ce qui ne prouve pas qu'il n'y en eut aucune.
 * L'ordre est donc forcé ici, pas rejoué : `force` retire l'attente de stabilité, sans quoi ce même
 * clic passe sous cette horloge.
 */
const cliquerSansAttendreLImage = (lien) => lien.click({ force: true });

/** Le cadre ne naît qu'avec un coffre (ADR 0069) : `page`, dans le même contexte, en pose un verrouillé. */
async function ouvrirEnVueComplete(page, coquille, lien) {
  await poserUnCoffreVerrouille(page);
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
  await ouvrirEnVueComplete(page, coquille, lien);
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
  await ouvrirEnVueComplete(page, coquille, lien);
  await auRalenti(context, coquille, async () => {
    await cliquerDansRails(coquille, lien, "GET", "/notes/500");
    await expect(servie.locator("#piece-note")).toBeVisible();
  });
});

// Vue guidée montée artificiellement, page de notes simulée, sans restauration : cette épreuve ne dit
// rien du geste d'une personne après une vraie restauration.
test("#500 : dans une vue guidée montée sans restauration, le même geste atteint le lien simulé", async ({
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
