import { attendreComposition } from "../e2e/clic-rails.mjs";

/** Le cadre imbriqué où vit ce que Rails rend. */
export function pageServie(page) {
  return page.frameLocator("#document-applicatif").frameLocator("#application-servie");
}

/** Navigue par un lien suivi par Playwright et vérifie l'URL exacte du cadre. */
export async function allerA(page, chemin, timeout = 120_000) {
  const cadre = pageServie(page);
  const url = await cadre.locator("body").evaluate((corps, vers) => {
    const lien = corps.ownerDocument.createElement("a");
    lien.id = "navigation-epreuve";
    lien.href = vers;
    lien.dataset.turbo = "false";
    lien.textContent = "Naviguer";
    corps.append(lien);
    return lien.href;
  }, chemin);
  const element = await page
    .frameLocator("#document-applicatif")
    .locator("#application-servie")
    .elementHandle({ timeout });
  const frame = await element.contentFrame();
  if (!frame) throw new Error("Le cadre applicatif est introuvable");
  await cadre.locator("#navigation-epreuve").scrollIntoViewIfNeeded({ timeout });
  await attendreComposition(page);
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (cadreNavigue) => cadreNavigue === frame && cadreNavigue.url() === url,
      timeout,
    }),
    frame.waitForURL(url, { timeout }),
    cadre.locator("#navigation-epreuve").click({ timeout }),
  ]);
}
