import { expect, test } from "@playwright/test";

// Laisser Chromium mettre à jour le hit-test après défilement du cadre inter-origine.
export async function attendreComposition(page) {
  await page.evaluate(
    () =>
      new Promise((resoudre) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resoudre())),
      ),
  );
}

// Avec context.route, le POST suivi de sa redirection peut manquer dans les
// événements réseau. Vérifier la navigation du cadre exact lorsque le scénario
// intercepte le descripteur. L'appelant contrôle ensuite le contenu rendu.
export async function cliquerDansRails(page, cible, methode, chemin, { navigation = false } = {}) {
  await expect
    .poll(() => cible.evaluate((element) => element.ownerDocument.readyState), {
      message: "Le document Rails et ses ressources doivent être chargés avant le clic",
      timeout: 30000,
    })
    .toBe("complete");
  const url = await cible.evaluate(
    (element, route) => new URL(route, element.ownerDocument.URL).href,
    chemin,
  );
  await test.step(
    "Centrer la cible et attendre la composition du cadre",
    async () => {
      // Une iframe hors écran peut suspendre ses trames. La faire défiler avant
      // de demander à Playwright d'éprouver la stabilité de sa cible.
      await page.locator("#document-applicatif").scrollIntoViewIfNeeded({ timeout: 10000 });
      await cible.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await attendreComposition(page);
    },
    { timeout: 20000 },
  );
  const cadre = navigation
    ? await (await cible.elementHandle({ timeout: 10000 })).ownerFrame()
    : null;
  if (navigation && !cadre) throw Error("Cadre Rails détaché");
  return test.step(
    `Clic et ${navigation ? "navigation après" : "départ de"} ${methode} ${chemin}`,
    async () =>
      Promise.all([
        navigation
          ? page.waitForEvent("framenavigated", {
              predicate: (frame) =>
                frame === cadre &&
                (methode === "POST"
                  ? frame.url().startsWith(url + "/") &&
                    /^[a-f0-9-]+$/.test(frame.url().slice(url.length + 1))
                  : frame.url() === url),
              timeout: 30000,
            })
          : page.waitForRequest(
              (requete) => requete.method() === methode && requete.url() === url,
              {
                timeout: 30000,
              },
            ),
        cible.click({ timeout: 15000 }),
      ]),
    { timeout: 35000 },
  );
}
