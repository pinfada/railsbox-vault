// #519 : application démarrée, menu « Coffre » ouvert, un refus naît dans la fenêtre et près du geste —
// Chromium seul, comme #502. Le refus suit le vrai geste (un code mal recopié) ; seul l'état
// « application démarrée » est simulé, faute de machine virtuelle dans cette suite.

import { expect, simulerLigneDuCycle, test, verifier } from "./outils-d-apparence.mjs";
import { jusquALAccueil, refuserUnCodeMalRecopie, revenirALAccueil } from "./outils-du-refus.mjs";

const FENETRES = [
  { width: 1366, height: 768 },
  { width: 1024, height: 600 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 320, height: 568 },
  { width: 683, height: 384 },
  { width: 512, height: 300 },
];
const GESTE = "#demander-retrait-codes";

test.skip(({ browserName }) => browserName !== "chromium", "l'étape 4 n'existe que sous Chromium");

async function demarree(page) {
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await expect(page.locator('[data-application="demarree"]')).toHaveCount(1);
}

const mesurer = (page) =>
  page.evaluate((selecteur) => {
    const noeud = (s) => document.querySelector(s);
    const boite = (s) => {
      const { top, bottom, left, right } = noeud(s).getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const decouvert = (s) => {
      const r = boite(s);
      const milieu = (r.left + r.right) / 2;
      return [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3].every((y) =>
        noeud(s).contains(document.elementFromPoint(milieu, y)),
      );
    };
    const refus = noeud("#parcours-refus");
    return {
      largeur: document.documentElement.clientWidth,
      hauteur: innerHeight,
      panneau: boite("main"),
      refus: boite("#parcours-refus"),
      bouton: boite(selecteur),
      champ: boite("#saisie-code-garde"),
      refusCoupe: refus.scrollHeight > refus.clientHeight + 1,
      refusDecouvert: decouvert("#parcours-refus"),
      boutonDecouvert: decouvert(selecteur),
      champDecouvert: decouvert("#saisie-code-garde"),
    };
  }, GESTE);

const seRecouvrent = (a, b) =>
  a.top < b.bottom && b.top < a.bottom && a.left < b.right && b.left < a.right;

function exigerLeRefusPresDuGeste(m, ou) {
  // La fenêtre VUE du panneau commence sous la barre et le bandeau du lien.
  expect(m.refus.top, `le haut du refus est à l'écran ${ou}`).toBeGreaterThanOrEqual(m.panneau.top);
  expect(m.refus.bottom, `le bas du refus est à l'écran ${ou}`).toBeLessThanOrEqual(m.hauteur);
  expect(m.refus.left, `la gauche du refus est à l'écran ${ou}`).toBeGreaterThanOrEqual(0);
  expect(m.refus.right, `la droite du refus est à l'écran ${ou}`).toBeLessThanOrEqual(m.largeur);
  expect(m.refusDecouvert, `rien ne couvre le refus ${ou}`).toBe(true);
  expect(m.boutonDecouvert, `rien ne couvre le bouton pressé ${ou}`).toBe(true);
  expect(seRecouvrent(m.refus, m.champ), `le refus laisse le champ libre ${ou}`).toBe(false);
  const ecart = Math.max(m.bouton.top - m.refus.bottom, m.refus.top - m.bouton.bottom);
  expect(ecart, `le refus touche presque le bouton ${ou}`).toBeLessThanOrEqual(12);
  // À 300 px de haut, la place au-dessus du bouton est trop courte : le refus défile dans son cadre.
  if (m.hauteur > 300) expect(m.refusCoupe, `le refus se lit sans défiler ${ou}`).toBe(false);
}

test("#519 : application démarrée, menu ouvert, le refus naît à l'écran, près du bouton pressé", async ({
  page,
}, testInfo) => {
  test.setTimeout(600_000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const code = await jusquALAccueil(page, { deuxCodes: true });
  // À chaque taille, une séance neuve : le refus NAÎT là, et l'épreuve ne défile ni ne ferme rien.
  for (const fenetre of FENETRES) {
    await page.setViewportSize(fenetre);
    await revenirALAccueil(page);
    await demarree(page);
    await refuserUnCodeMalRecopie(page, code);
    const ou = `à ${fenetre.width}x${fenetre.height}`;
    exigerLeRefusPresDuGeste(await mesurer(page), ou);
    await verifier(page, testInfo, `refus-demarree-${fenetre.width}x${fenetre.height}`);
    await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
    exigerLeRefusPresDuGeste(await mesurer(page), `en couleurs forcées, ${ou}`);
    await verifier(page, testInfo, `refus-demarree-forcees-${fenetre.width}x${fenetre.height}`);
    await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
    // Au clavier : le refus s'annonce comme une alerte, et le champ à corriger reste à l'écran.
    await expect(page.getByRole("alert")).not.toBeEmpty();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#saisie-code-garde")).toBeFocused();
    expect((await mesurer(page)).champDecouvert, `le champ à corriger se voit ${ou}`).toBe(true);
  }
});

test("#519 : bouton pressé en tête du panneau, le refus passe dessous", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const code = await jusquALAccueil(page, { deuxCodes: true });
  await page.setViewportSize({ width: 1024, height: 600 });
  await demarree(page);
  await page.locator("#menu-du-coffre > summary").click();
  const faux = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
  await page.getByLabel("Code de récupération que vous gardez", { exact: true }).fill(faux);
  await page.locator(GESTE).evaluate((noeud) => {
    noeud.focus({ preventScroll: true });
    const panneau = document.querySelector("main");
    const ecart = noeud.getBoundingClientRect().top - panneau.getBoundingClientRect().top;
    panneau.scrollTop += ecart - 64;
  });
  await page.keyboard.press("Enter");
  await expect(page.locator("#retrait-codes-etat")).toContainText("retrait-codes:refuse:");
  const m = await mesurer(page);
  expect(m.refus.top, "le refus passe sous le bouton").toBeGreaterThanOrEqual(m.bouton.bottom);
  expect(m.refus.bottom, "le refus reste à l'écran").toBeLessThanOrEqual(m.hauteur);
  expect(m.boutonDecouvert, "rien ne couvre le bouton pressé").toBe(true);
});
