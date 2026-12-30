import { test, expect } from "@playwright/test";
import { allerA } from "./application-exterieure.spec.mjs";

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
