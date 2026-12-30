// Une partie par processus, avec des CPU réservés. Ne pas cumuler les charges sur les mêmes CPU.
// taskset -c 0-3 node tests/browser/mesurer-clic-panneau.mjs --origine=http://127.0.0.1:4173 \
//   --ouvriers=3 --paragraphes=200 --essais=40 --partie=1/2
// Les parties 1/2 et 2/2 couvrent ensemble 40 essais par délai. « offert » vise le premier instant
// où elementFromPoint désigne la commande. Les délais numériques partent de l'ouverture du menu.
import { parseArgs } from "node:util";
import { setTimeout as attendre } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { chromium } from "@playwright/test";
import { CHROMIUM_COMPLET } from "../../playwright.e2e.config.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { ecran, monterLeRetourDuParcours } from "./support-clic-panneau.mjs";

const { values } = parseArgs({
  options: {
    origine: { type: "string", default: SHELL_ORIGIN },
    ouvriers: { type: "string", default: "0" },
    paragraphes: { type: "string", default: "200" },
    essais: { type: "string", default: "40" },
    delais: { type: "string", default: "0,16,33,50,100,200,400" },
    partie: { type: "string", default: "1/1" },
  },
});
const ouvriers = Number(values.ouvriers);
const paragraphes = Number(values.paragraphes);
const essais = Number(values.essais);
const [partie, total] = values.partie.split("/").map(Number);
const delais = values.delais
  .split(",")
  .map((valeur) => (valeur === "offert" ? valeur : Number(valeur)));
const entier = (valeur) => Number.isSafeInteger(valeur) && valeur >= 0;
if (
  ![ouvriers, paragraphes, essais, partie, total].every(entier) ||
  !essais ||
  partie < 1 ||
  partie > total ||
  !delais.every((d) => d === "offert" || entier(d))
) {
  throw new Error("Paramètres de mesure invalides");
}

const { channel, launchOptions } = CHROMIUM_COMPLET;
const navigateur = await chromium.launch({ channel, ...launchOptions });
const charge = [];
try {
  const contexte = await navigateur.newContext();
  const source = new URL("/document-applicatif.html", APP_ORIGIN).href;
  await contexte.route(source, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<h1>Note relue</h1>${'<p style="filter:blur(0.8px);background:linear-gradient(90deg,white,silver)">Paragraphe de mesure</p>'.repeat(paragraphes)}`,
    }),
  );
  await contexte.addInitScript(() => {
    globalThis.appui457 = null;
    globalThis.clic457 = null;
    document.addEventListener(
      "click",
      (geste) => {
        globalThis.clic457 = geste.target.id || geste.target.tagName;
      },
      true,
    );
    document.addEventListener(
      "pointerdown",
      (geste) => {
        globalThis.appui457 = {
          instant: performance.timeOrigin + geste.timeStamp,
          cible: geste.target.id || geste.target.tagName,
        };
      },
      true,
    );
  });
  const page = await contexte.newPage();
  await monterLeRetourDuParcours(page, new URL("/index.html", values.origine).href, source);
  const cadre = page.frameLocator("#document-applicatif");
  await cadre.getByRole("heading", { name: "Note relue" }).waitFor();
  for (let i = 0; i < ouvriers; i++) {
    charge.push(new Worker("for (;;) Math.sqrt(Math.random());", { eval: true }));
  }
  console.log(
    JSON.stringify({ moteur: navigateur.version(), ouvriers, paragraphes, partie, total }),
  );
  for (let essai = partie - 1; essai < essais; essai += total) {
    for (const delai of delais) {
      await page.evaluate(() => {
        document.getElementById("parcours-retour-application").click();
        document.getElementById("menu-du-coffre").open = false;
      });
      // Laisser le cadre fermé reprendre sa largeur entre deux gestes indépendants.
      await attendre(80);
      const documentApplicatif = page.frames().find((frame) => frame.url() === source);
      await documentApplicatif.evaluate(() => {
        globalThis.appui457 = null;
      });
      const ouverture = await page.evaluate(() => {
        globalThis.appui457 = null;
        globalThis.clic457 = null;
        const bouton = document.getElementById("parcours-continuer");
        if (
          new URL(location.href).searchParams.get("etape") !== "4" ||
          bouton.textContent !== "Continuer : Restaurer sur un autre appareil"
        ) {
          throw new Error("L’essai n’est pas revenu au second passage vers la restauration");
        }
        const instant = performance.timeOrigin + performance.now();
        document.getElementById("menu-du-coffre").open = true;
        return instant;
      });
      const point = await page.waitForFunction(
        ({ ouverture, delai }) => {
          const bouton = document.getElementById("parcours-continuer");
          const boite = bouton.getBoundingClientRect();
          const x = boite.x + boite.width / 2;
          const y = boite.y + boite.height / 2;
          const age = performance.timeOrigin + performance.now() - ouverture;
          return (delai === "offert" || age >= delai) &&
            document.elementFromPoint(x, y) === bouton &&
            !bouton.disabled
            ? { x, y, age }
            : null;
        },
        { ouverture, delai },
        { polling: 1, timeout: 5_000 },
      );
      const visee = await point.jsonValue();
      await page.mouse.click(visee.x, visee.y);
      await point.dispose();
      const [coquille, application] = await Promise.all(
        [page, documentApplicatif].map((document) => document.evaluate(() => globalThis.appui457)),
      );
      const constat = await page.evaluate(() => ({
        etape: new URL(location.href).searchParams.get("etape"),
        clic: globalThis.clic457,
      }));
      const atteint = constat.etape === "7";
      if (atteint) await ecran(page, "Restaurer sur un autre appareil").waitFor({ timeout: 5_000 });
      const appui = coquille ?? application;
      console.log(
        JSON.stringify({
          essai,
          delai,
          offreMs: visee.age,
          appuiMs: appui ? appui.instant - ouverture : null,
          document: coquille ? "coquille" : application ? "application" : null,
          atteint,
          clic: constat.clic,
          cible: appui?.cible,
        }),
      );
    }
  }
} finally {
  await Promise.all(charge.map((ouvrier) => ouvrier.terminate()));
  await navigateur.close();
}
