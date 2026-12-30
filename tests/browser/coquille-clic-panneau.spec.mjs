import { expect, test } from "../support/test.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const ecran = (page, name) => page.getByRole("heading", { name, exact: true, level: 2 });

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
  // Monter le vrai parcours sur le document de la coquille, avec un coffre déjà ouvert et
  // la progression du second passage vers la restauration. Aucun démarrage de VM.
  await retour.route(`${SHELL_ORIGIN}/main.mjs`, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "" }),
  );
  await retour.goto(`${accueil}?etape=4`);
  await retour.evaluate(async (source) => {
    const { creerParcoursDeLaPage } = await import("/coquille/parcours-de-la-page.mjs");
    const { creerEtat } = await import("/src/coquille/phases-de-la-revocation.mjs");
    const { PROGRESSION_INITIALE, ecrireProgression } = await import("/src/coquille/parcours.mjs");
    const racine = await navigator.storage.getDirectory();
    const fichier = await racine.getFileHandle("parcours.json", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(ecrireProgression({ ...PROGRESSION_INITIALE, etapeAtteinte: 7 }));
    await flux.close();
    const constat = { feuilleEprouvee: true };
    const coffre = creerEtat({
      phase: "P",
      indice: false,
      donnees: Object.freeze({
        lecture: 1,
        public: { moyens: ["phrase"], nombreDeCodes: 1 },
        constat,
      }),
    });
    creerParcoursDeLaPage({
      document,
      location,
      history,
      navigateur: navigator,
      revocation: {
        abonner() {},
        appliquer() {},
        definirLIndice() {},
        etat: () => coffre,
        lireLeConstat: () => constat,
        projection: () => ({ vue: { ecranImpose: null } }),
      },
    });
    const cadre = document.createElement("iframe");
    cadre.id = "document-applicatif";
    cadre.src = source;
    document.getElementById("cadre-applicatif").append(cadre);
  }, application);
  await expect(ecran(retour, "Travailler dans l'application")).toBeVisible();
  await retour.locator("#cycle-etat").evaluate((ligne) => {
    ligne.textContent = "cycle:application-demarree";
  });
  await expect(retour.locator("html")).toHaveAttribute("data-travail-pret", "true");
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
});
