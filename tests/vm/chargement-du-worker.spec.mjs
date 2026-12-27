// Le banc CONSTATE le chargement de son Worker avant de l'annoncer prêt (#243).
//
// La panne reproduite ici est celle des nocturnes des 17, 22 et 26/12/2026 : le moteur annule une
// requête du graphe de modules du Worker (`net::ERR_NETWORK_CHANGED` dans les traces), le Worker ne
// charge pas, et son événement `error` ne porte aucun message. Avant #243 le banc affichait quand
// même « Worker runtime prêt. », puis laissait la demande du scénario sans réponse jusqu'au délai
// de 300 s de l'épreuve — ou publiait une « mort du Worker » selon l'ordre d'arrivée.
//
// L'annulation est provoquée par `page.route` : elle ne dépend d'aucun artefact v86 et d'aucun
// boot. Chromium seulement, comme le reste de la suite (`playwright.vm.config.mjs`).

import { expect, test } from "@playwright/test";

/** Un module du graphe du Worker runtime, que la page du banc n'importe pas elle-même. */
const MODULE_DU_WORKER = "**/src/vm/memory-block-backend.mjs";

test("un chargement annulé une fois est rejoué, et le rejeu se lit", async ({ page }) => {
  let annulations = 0;
  await page.route(MODULE_DU_WORKER, (route) => {
    if (annulations === 0) {
      annulations += 1;
      return route.abort("internetdisconnected");
    }
    return route.continue();
  });

  const avertissements = [];
  page.on("console", (message) => {
    if (message.type() === "warning") avertissements.push(message.text());
  });
  await page.goto("/vm/");
  await expect(page.locator("#etat")).toHaveText("Worker runtime prêt.", { timeout: 60_000 });
  expect(annulations, "la requête du Worker a bien été interceptée").toBe(1);

  const chargement = await page.evaluate(() => globalThis.bancVault.chargementDuWorker());
  expect(chargement.tentatives).toBe(2);
  expect(chargement.echecs).toHaveLength(1);
  expect(chargement.echecs[0]).toMatch(/erreur du Worker sans message/);
  // Le rejeu se lit aussi dans la console de la page, donc dans la trace de toute épreuve du banc.
  expect(avertissements.join("\n")).toMatch(/Chargement du Worker runtime manqué \(tentative 1\)/);
});

test("une exception à l'évaluation d'un module n'est pas rejouée : son message est publié", async ({
  page,
}) => {
  let demandes = 0;
  await page.route(MODULE_DU_WORKER, (route) => {
    demandes += 1;
    return route.fulfill({
      contentType: "text/javascript",
      body: "throw new Error('boum'); export const openMemoryVolume = null;",
    });
  });

  await page.goto("/vm/");
  await expect(page.locator("#etat")).toHaveText(/^Échec : Erreur du Worker runtime : .*boum/);
  expect(demandes, "une seule tentative de chargement").toBe(1);
});

test("un chargement toujours annulé échoue en le disant, sans laisser de demande en attente", async ({
  page,
}, testInfo) => {
  // Bien en deçà des 300 s que l'épreuve du boot attendait avant #243 : une demande sans réponse
  // fait échouer CETTE épreuve en vingt secondes.
  testInfo.setTimeout(20_000);
  await page.route(MODULE_DU_WORKER, (route) => route.abort("internetdisconnected"));

  await page.goto("/vm/");
  await expect(page.locator("#etat")).toHaveText(
    /^Échec : Chargement du Worker runtime manqué 3 fois de suite/,
  );

  const refus = await page.evaluate(() =>
    globalThis.bancVault.executer({ scenario: "barrier", mode: "full" }).then(
      () => null,
      (erreur) => erreur.message,
    ),
  );
  expect(refus).toMatch(/Chargement du Worker runtime manqué 3 fois de suite/);
});
