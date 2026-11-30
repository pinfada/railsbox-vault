import { test, expect } from "@playwright/test";

for (const largeur of [320, 768, 1024, 1440]) {
  test(`barre compacte : panneau sans chevauchement à ${largeur} px`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto("/index.html", { waitUntil: "domcontentloaded" });
    await page.evaluate(async () => {
      document.documentElement.dataset.travailPret = "true";
      const { creerLaBarreDuCoffre } = await import("/coquille/barre-du-coffre.mjs");
      creerLaBarreDuCoffre({ doc: document, noeud: (id) => document.getElementById(id) })(true);
    });
    for (const id of ["sauvegarder-le-coffre", "verrouiller-le-coffre", "parcours-continuer"]) {
      await expect(page.locator(`#gestes-du-panneau > #${id}`)).toHaveCount(1, { timeout: 1000 });
    }
    await page.locator("#menu-du-coffre > summary").click();
    const lien = page.getByRole("link", { name: "Aller au panneau du coffre" });
    await expect(lien).toBeVisible();
    const boiteLien = await lien.boundingBox();
    const boitePanneau = await page.locator("#parcours").boundingBox();
    expect(boiteLien.y + boiteLien.height).toBeLessThanOrEqual(boitePanneau.y);
    await lien.click();
    await expect(page.locator("#parcours-titre")).toBeFocused();
  });
}
