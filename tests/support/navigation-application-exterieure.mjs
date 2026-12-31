import { URL } from "node:url";

export function pageServie(page) {
  return page.frameLocator("#document-applicatif").frameLocator("#application-servie");
}

export async function allerA(page, chemin, timeout = 120_000) {
  const element = await page
    .frameLocator("#document-applicatif")
    .locator("#application-servie")
    .elementHandle({ timeout });
  const frame = await element.contentFrame();
  if (!frame) throw new Error("Le cadre applicatif est introuvable");
  const url = new URL(chemin, frame.url()).href;
  const arrivee = page.waitForEvent("framenavigated", {
    predicate: (cadre) => cadre === frame && cadre.url() === url,
    timeout,
  });
  let contexteDetruit;
  const evaluation = pageServie(page)
    .locator("body")
    .evaluate((corps, vers) => {
      const fenetre = corps.ownerDocument.defaultView;
      fenetre.setTimeout(() => fenetre.location.assign(vers), 0);
    }, chemin)
    .catch((erreur) => {
      if (!/Execution context was destroyed/.test(erreur.message)) throw erreur;
      contexteDetruit = erreur;
    });
  try {
    await Promise.all([arrivee, evaluation]);
  } catch (erreur) {
    if (contexteDetruit && erreur.name === "TimeoutError") {
      throw new Error(`${erreur.message}\nÉvaluation interrompue : ${contexteDetruit.message}`, {
        cause: erreur,
      });
    }
    throw erreur;
  }
}
