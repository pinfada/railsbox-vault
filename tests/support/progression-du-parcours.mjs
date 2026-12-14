import { expect } from "@playwright/test";

/** Relit `parcours.json` dans l'OPFS de l'origine de confiance, comme la page l'y écrit. */
export async function lireLaProgression(page) {
  return page.evaluate(async () => {
    const racine = await globalThis.navigator.storage.getDirectory();
    const fichier = await (await racine.getFileHandle("parcours.json")).getFile();
    return JSON.parse(await fichier.text());
  });
}

/** Publie le relevé du relais sans démarrer Rails. */
export async function simulerPremiereReponseRails(page) {
  await page.locator("#coquille-rapport").evaluate((noeud) => {
    const rapport = JSON.parse(noeud.textContent);
    rapport.relais.premiereReussite = true;
    noeud.textContent = JSON.stringify(rapport);
  });
}

export async function demanderLeCode(page, timeout = 60_000) {
  await expect(
    page.getByRole("heading", { name: "Travailler dans l'application", level: 2, exact: true }),
  ).toBeVisible({ timeout });
  await simulerPremiereReponseRails(page);
  await page
    .getByRole("button", { name: "Enregistrer mon code de récupération", exact: true })
    .click({
      timeout,
    });
}
