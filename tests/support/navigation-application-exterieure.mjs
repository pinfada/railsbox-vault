import { expect } from "@playwright/test";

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
    lien.textContent = "Naviguer";
    corps.append(lien);
    return lien.href;
  }, chemin);
  await cadre.locator("#navigation-epreuve").click({ timeout });
  await expect
    .poll(() => cadre.locator("body").evaluate((corps) => corps.ownerDocument.URL), {
      timeout,
    })
    .toBe(url);
}
