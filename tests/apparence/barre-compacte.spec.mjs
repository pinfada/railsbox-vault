import { test, expect } from "@playwright/test";

for (const largeur of [320, 768, 1024, 1440]) {
  test(`barre compacte : panneau sans chevauchement à ${largeur} px`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const reponse = await page.request.get("/index.html");
    const html = (await reponse.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    await page.goto("/coquille/parcours.css");
    await page.setContent(html.replace("<head>", '<head><base href="/">'));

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
    const boitePanneau = await page.locator("#parcours-titre").boundingBox();
    expect(boiteLien.y + boiteLien.height).toBeLessThanOrEqual(boitePanneau.y);
    await lien.click();
    await expect(page.locator("#parcours-titre")).toBeFocused();
  });
}
