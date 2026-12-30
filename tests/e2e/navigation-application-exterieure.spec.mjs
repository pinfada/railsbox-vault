import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";

// Charge le geste réel sans enregistrer une seconde fois le scénario VM.
const source = readFileSync(new URL("./application-exterieure.spec.mjs", import.meta.url), "utf8");
const geste = source.slice(
  source.indexOf("async function allerA("),
  source.indexOf("\n/** RETIRE les instantanés"),
);
const pageServie = (page) =>
  page.frameLocator("#document-applicatif").frameLocator("#application-servie");
const allerA = new Function("expect", "BUDGET_GESTE_MS", "pageServie", `return (${geste})`)(
  expect,
  3000,
  pageServie,
);

// Retient la réponse de toute évaluation : la navigation programmée peut ainsi détruire son contexte.
function retarderEvaluation(page) {
  const cadre = (original) => ({
    frameLocator: (selecteur) => cadre(original.frameLocator(selecteur)),
    locator: (selecteur) => {
      const localisateur = original.locator(selecteur);
      return new Proxy(localisateur, {
        get(objet, propriete) {
          if (propriete === "evaluate") {
            return (fonction, argument) =>
              objet.evaluate(
                async (element, { source, argument }) => {
                  const resultat = (0, eval)(`(${source})`)(element, argument);
                  await new Promise((resolve) => setTimeout(resolve, 100));
                  return resultat;
                },
                { source: fonction.toString(), argument },
              );
          }
          const valeur = objet[propriete];
          return typeof valeur === "function" ? valeur.bind(objet) : valeur;
        },
      });
    },
  });
  return { frameLocator: (selecteur) => cadre(page.frameLocator(selecteur)) };
}

test("#513 : la navigation précède la réponse de l'évaluation", async ({ page }) => {
  await page.route("http://exemple.test/**", async (route) => {
    const chemin = new URL(route.request().url()).pathname;
    await route.fulfill({
      contentType: "text/html",
      body:
        chemin === "/"
          ? '<iframe id="document-applicatif" src="/cadre"></iframe>'
          : chemin === "/cadre"
            ? '<iframe id="application-servie" src="/depart"></iframe>'
            : `<body>${chemin}</body>`,
    });
  });
  await page.goto("http://exemple.test/");
  await allerA(retarderEvaluation(page), "/notes");
  await expect(
    page.frameLocator("#document-applicatif").frameLocator("#application-servie").locator("body"),
  ).toHaveText("/notes");
});

for (const destination of ["bloquee", "ailleurs"]) {
  test(`#513 : une navigation ${destination} échoue`, async ({ page }) => {
    await page.route("http://exemple.test/**", async (route) => {
      const chemin = new URL(route.request().url()).pathname;
      if (chemin === "/notes" && destination === "bloquee") return route.abort();
      if (chemin === "/notes" && destination === "ailleurs")
        return route.fulfill({ status: 302, headers: { location: "/autre" } });
      return route.fulfill({
        contentType: "text/html",
        body:
          chemin === "/"
            ? '<iframe id="document-applicatif" src="/cadre"></iframe>'
            : chemin === "/cadre"
              ? '<iframe id="application-servie" src="/depart"></iframe>'
              : `<body>${chemin}</body>`,
      });
    });
    await page.goto("http://exemple.test/");
    await expect(allerA(page, "/notes", 500)).rejects.toThrow();
  });
}
