import { expect, test } from "../support/test.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

import { ecran, monterLeRetourDuParcours } from "./support-clic-panneau.mjs";

test.use({
  launchOptions: { args: ["--run-all-compositor-stages-before-draw", "--site-per-process"] },
});
test.skip(
  ({ browserName, headless }) =>
    browserName !== "chromium" || process.platform !== "linux" || !headless,
  "Le contrôle des images du compositeur est disponible dans Chromium headless sous Linux",
);

test("#457 : le premier clic proposé dans le panneau atteint la coquille", async ({
  browser,
  context,
  page,
}) => {
  const accueil = new URL("/index.html", SHELL_ORIGIN).toString();
  const application = new URL("/document-applicatif.html", APP_ORIGIN).toString();
  await context.route(application, (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Note relue</h1>" }),
  );
  const session = await context.newCDPSession(page);
  const { targetInfo } = await session.send("Target.getTargetInfo");
  await session.detach();
  const navigateur = await browser.newBrowserCDPSession();
  const prochainePage = context.waitForEvent("page");
  await navigateur.send("Target.createTarget", {
    url: "about:blank",
    browserContextId: targetInfo.browserContextId,
    enableBeginFrameControl: true,
  });
  await navigateur.detach();
  const retour = await prochainePage;
  const compositeur = await context.newCDPSession(retour);
  const image = () => compositeur.send("HeadlessExperimental.beginFrame");
  await monterLeRetourDuParcours(retour, accueil, application);
  const cadre = retour.locator("#document-applicatif");
  const note = cadre.contentFrame().getByRole("heading", { name: "Note relue" });
  await expect(note).toBeVisible();
  await image();
  await image();
  const avant = await cadre.boundingBox();
  await note.evaluate((element) => {
    document.addEventListener("pointermove", () => (element.dataset.survole = "oui"), {
      once: true,
    });
  });
  await retour.mouse.move(avant.x + avant.width - 100, avant.y + avant.height / 2);
  await expect(note).toHaveAttribute("data-survole", "oui");

  const menu = retour.locator("#menu-du-coffre");
  await menu.evaluate((element) => {
    element.open = true;
  });
  const continuer = retour.locator("#parcours-continuer");
  const commandeOfferte = () =>
    continuer.evaluate((element) => {
      const rectangle = element.getBoundingClientRect();
      const x = rectangle.x + rectangle.width / 2;
      const y = rectangle.y + rectangle.height / 2;
      return document.elementFromPoint(x, y) === element && !element.disabled ? { x, y } : null;
    });
  // Le navigateur n'a pas encore composé le panneau. Avancer image par image uniquement jusqu'à
  // ce que la commande soit offerte, puis produire un appui et un relâchement au même point.
  let point = await commandeOfferte();
  for (let numero = 0; point === null && numero < 3; numero++) {
    await image();
    point = await commandeOfferte();
  }
  expect(point, "la commande est offerte à l'ouverture du panneau").not.toBeNull();
  const apres = await cadre.boundingBox();
  expect(point.x).toBeLessThan(avant.x + avant.width);
  expect(point.x).toBeGreaterThan(apres.x + apres.width);
  const gestesRecus = [];
  await retour.exposeBinding("noterGeste457", ({ frame }, type, cible) => {
    gestesRecus.push({
      cadre: frame === retour.mainFrame() ? "coquille" : "application",
      type,
      cible,
    });
  });
  await Promise.all(
    retour.frames().map((frame) =>
      frame.evaluate(() => {
        for (const type of ["pointerdown", "pointerup", "click"]) {
          document.addEventListener(
            type,
            (event) => globalThis.noterGeste457(type, event.target.id || event.target.tagName),
            { capture: true, once: true },
          );
        }
      }),
    ),
  );
  await retour.mouse.click(point.x, point.y);
  await image();
  expect(gestesRecus).toEqual(
    ["pointerdown", "pointerup", "click"].map((type) => ({
      cadre: "coquille",
      type,
      cible: "parcours-continuer",
    })),
  );
  await expect(ecran(retour, "Restaurer sur un autre appareil")).toBeVisible({ timeout: 1_000 });

  await retour.locator("#parcours-retour-application").evaluate((element) => element.click());
  await expect(retour.locator("#parcours-titre")).toHaveText("Travailler dans l'application");
  await menu.evaluate((element) => {
    element.open = false;
    element.querySelector("summary").focus();
  });
  // Le clavier peut atteindre les gestes même si aucune nouvelle image n'a été composée.
  await retour.keyboard.press("Enter");
  await retour.keyboard.press("Tab");
  await retour.keyboard.press("Tab");
  const sauvegarder = retour.getByRole("button", { name: "Sauvegarder mon coffre", exact: true });
  await expect(sauvegarder).toBeFocused();
  await expect(retour.locator("#gestes-du-panneau")).toHaveCSS("opacity", "1");
  await menu.evaluate((element) => {
    element.open = true;
  });
  await expect(sauvegarder).toBeFocused();
  await expect(retour.locator("#gestes-du-panneau")).toHaveCSS("opacity", "1");
});

test("#457 : le repli ouvre les gestes après une seconde visible sans signal", async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.signauxDuPanneau = [];
    globalThis.PerformanceObserver = class extends PerformanceObserver {
      constructor(recevoir) {
        super(recevoir);
        globalThis.signauxDuPanneau.push(() =>
          recevoir({
            getEntries: () => [
              {
                element: document.querySelector('[elementtiming="panneau-du-coffre"]'),
                renderTime: 1,
              },
            ],
          }),
        );
      }
      observe() {}
    };
  });
  const accueil = new URL("/index.html", SHELL_ORIGIN).toString();
  const application = new URL("/document-applicatif.html", APP_ORIGIN).toString();
  await page.route(application, (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Note relue</h1>" }),
  );
  await monterLeRetourDuParcours(page, accueil, application);
  const origine = Date.now();
  await page.clock.install({ time: origine });
  await page.clock.pauseAt(origine + 10_000);

  const panneau = page.locator("#gestes-du-panneau");
  const menu = page.locator("#menu-du-coffre");
  const ouvrir = (ouvert) =>
    menu.evaluate((element, valeur) => {
      element.open = valeur;
    }, ouvert);
  const visibilite = (etat) =>
    page.evaluate((valeur) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: valeur });
      document.dispatchEvent(new Event("visibilitychange"));
    }, etat);
  const attendreLeSignal = async () => {
    await expect(panneau).toHaveCSS("pointer-events", "none");
    await expect(panneau).toHaveCSS("opacity", "0");
  };
  const gestesOfferts = async () => {
    await expect(panneau).toHaveCSS("pointer-events", "auto");
    await expect(panneau).toHaveCSS("opacity", "1");
  };

  await visibilite("hidden");
  await ouvrir(true);
  await page.clock.runFor(2_000);
  await attendreLeSignal();
  await visibilite("visible");
  await page.clock.runFor(400);
  await visibilite("hidden");
  await page.clock.runFor(2_000);
  await attendreLeSignal();
  await visibilite("visible");
  await page.clock.runFor(599);
  await attendreLeSignal();
  await page.clock.runFor(1);
  await gestesOfferts();

  await page.evaluate(() => {
    const programmer = globalThis.setTimeout;
    globalThis.replisDeclenches = 0;
    globalThis.setTimeout = (rappel, delai, ...argumentsDuRappel) =>
      programmer(
        delai === 1_000
          ? (...args) => {
              globalThis.replisDeclenches++;
              rappel(...args);
            }
          : rappel,
        delai,
        ...argumentsDuRappel,
      );
  });
  await ouvrir(false);
  await ouvrir(true);
  await page.clock.runFor(400);
  await ouvrir(false);
  await ouvrir(true);
  await page.clock.runFor(600);
  await attendreLeSignal();
  await page.evaluate(() => globalThis.signauxDuPanneau.at(-2)());
  await attendreLeSignal();
  await page.evaluate(() => globalThis.signauxDuPanneau.at(-1)());
  await gestesOfferts();
  await page.clock.runFor(400);
  await gestesOfferts();
  expect(await page.evaluate(() => globalThis.replisDeclenches)).toBe(0);
});
