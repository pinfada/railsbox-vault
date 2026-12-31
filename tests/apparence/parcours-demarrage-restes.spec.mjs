// #518 et #534 : les restes de l'écran de démarrage. La carte d'attente tient dans la fenêtre ; avec ou
// sans bandeau, l'anneau décoratif entoure la phrase entière, ou n'est pas là. Le démarrage est un vrai
// clic (`outils-du-refus.mjs`) ; seuls la première réponse de Rails et, pour le message long, le temps
// écoulé sont simulés. Chromium seul (Firefox et WebKit éphémère n'atteignent pas l'étape 4).

import { simulerPremiereReponseRails } from "../support/progression-du-parcours.mjs";
import { expect, jusquAuTravail, test, verifier } from "./outils-d-apparence.mjs";
import {
  demarrerEtRetenir,
  jusquAuTravailSansFeuille,
  servirUnAutreTexte,
} from "./outils-du-refus.mjs";

test.skip(({ browserName }) => browserName !== "chromium", "l'étape 4 n'existe que sous Chromium");
// Des barres de défilement CLASSIQUES : elles prennent de la largeur, comme sous Windows.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const fenetres = (...tailles) => tailles.map(([width, height]) => ({ width, height }));
/** Les tailles du ticket, qui débordaient avec le bandeau et son geste. */
const DE_LA_CARTE = fenetres(
  [560, 375],
  [580, 375],
  [600, 375],
  [620, 375],
  [667, 375],
  [320, 568],
);
/** Là où tout tenait déjà, le texte garde sa taille. */
const SANS_REDUCTION = fenetres([390, 844], [375, 667], [1366, 768]);
/** Aux tailles courantes, l'anneau est là : l'épreuve ne passe pas en le masquant partout. */
const AVEC_ANNEAU = fenetres([1366, 768], [390, 844], [768, 1024], [375, 667]);
/** Ailleurs, les deux issues sont permises : un anneau entier autour de la phrase, ou rien. */
const DE_L_ANNEAU = [
  ...AVEC_ANNEAU,
  ...fenetres(
    [1920, 1080],
    [1366, 664],
    [1024, 768],
    [700, 664],
    [320, 664],
    [320, 663],
    [1024, 600],
    [844, 390],
    [667, 375],
    [320, 568],
    [512, 300],
  ),
];

/**
 * Avec le bandeau (#534), la place manque plus souvent : l'anneau est exigé aux tailles hautes et aux
 * bords des seuils de la feuille, et permis ailleurs seulement s'il entoure la phrase.
 */
const AVEC_ANNEAU_ET_BANDEAU = fenetres(
  [1920, 1080],
  [768, 1024],
  [390, 844],
  [340, 840],
  [659, 840],
  [660, 960],
  [1024, 960],
);
const DE_L_ANNEAU_AVEC_BANDEAU = [
  ...AVEC_ANNEAU_ET_BANDEAU,
  ...fenetres(
    [2560, 1440],
    [412, 915],
    [1920, 950],
    [1440, 900],
    [1366, 768],
    [1366, 650],
    [1024, 768],
    [360, 800],
    [375, 667],
    [320, 900],
    [320, 568],
  ),
];

/** « C'est plus long que prévu… » : la vraie phrase, dite sans attendre deux minutes. */
const direQueCEstLong = (page) =>
  servirUnAutreTexte(
    page,
    "textes-du-parcours.mjs",
    "secondes >\n    (premier",
    "(secondes = 130) >\n    (premier",
  );

for (const long of [false, true]) {
  const message = long ? "message long" : "premier message";

  test(`#518 (1) : ${message}, la carte d'attente tient dans la fenêtre, bandeau et geste compris`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    if (long) await direQueCEstLong(page);
    await jusquAuTravailSansFeuille(page);
    await demarrerEtRetenir(page);
    await simulerPremiereReponseRails(page);
    await expect(page.locator("#parcours-enregistrer-code")).toBeVisible();
    await expect(page.locator("#parcours-attente")).toContainText(
      long ? "plus long que prévu" : "environ deux minutes",
    );

    for (const fenetre of DE_LA_CARTE) {
      await page.setViewportSize(fenetre);
      const etiquette = `${fenetre.width}x${fenetre.height}`;
      await verifier(page, testInfo, etiquette);
      const releve = await page.evaluate(() => {
        const noeuds = [
          "header.entete-du-coffre",
          "#rappel-de-recuperation",
          "#cycle-description",
          "#parcours-progression",
          "#parcours-attente",
        ].map((selecteur) => document.querySelector(selecteur));
        return {
          boites: noeuds.map((n) => n.getBoundingClientRect().toJSON()),
          coupes: noeuds
            .slice(1)
            .flatMap((n) => [n, ...n.querySelectorAll("p, button")])
            .filter((n) => n.scrollHeight > n.clientHeight + 1 && n.clientHeight > 0)
            .map((n) => n.id || n.tagName),
          hauteurDefilable: document.documentElement.scrollHeight,
          petitesPolices: noeuds
            .slice(1)
            .flatMap((n) => [n, ...n.querySelectorAll("p, button")])
            .filter((n) => parseFloat(getComputedStyle(n).fontSize) < 13).length,
        };
      });
      expect(
        releve.boites.at(-1).bottom,
        `la carte d'attente tient dans la fenêtre à ${etiquette}`,
      ).toBeLessThanOrEqual(fenetre.height + 0.5);
      expect(releve.hauteurDefilable, `rien à faire défiler à ${etiquette}`).toBeLessThanOrEqual(
        fenetre.height + 1,
      );
      for (let i = 1; i < releve.boites.length; i += 1) {
        expect(
          releve.boites[i - 1].bottom,
          `aucun recouvrement entre les blocs ${i - 1} et ${i} à ${etiquette}`,
        ).toBeLessThanOrEqual(releve.boites[i].top + 0.5);
      }
      expect(releve.coupes, `aucun texte coupé à ${etiquette}`).toEqual([]);
      expect(releve.petitesPolices, `rien sous 13 px à ${etiquette}`).toBe(0);
    }
    for (const fenetre of SANS_REDUCTION) {
      await page.setViewportSize(fenetre);
      await expect(
        page.locator("#parcours-attente"),
        `texte non réduit à ${fenetre.width}x${fenetre.height}`,
      ).toHaveCSS("font-size", "16px");
    }
  });
}

for (const long of [false, true]) {
  for (const bandeau of [false, true]) {
    const message = long ? "message long" : "premier message";
    const [ticket, cas] = bandeau ? ["#534", "avec le bandeau"] : ["#518 (3)", "sans bandeau"];
    const exigees = bandeau ? AVEC_ANNEAU_ET_BANDEAU : AVEC_ANNEAU;

    test(`${ticket} : ${message}, ${cas}, l'anneau entoure toute la phrase ou n'est pas là`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      if (long) await direQueCEstLong(page);
      if (bandeau) await jusquAuTravailSansFeuille(page);
      else await jusquAuTravail(page);
      await demarrerEtRetenir(page);
      if (bandeau) {
        // Le bandeau le plus haut : son geste n'apparaît qu'à la première réponse de Rails.
        await simulerPremiereReponseRails(page);
        await expect(page.locator("#parcours-enregistrer-code")).toBeVisible();
      } else {
        await expect(page.locator("#rappel-de-recuperation")).toBeHidden();
      }

      for (const fenetre of bandeau ? DE_L_ANNEAU_AVEC_BANDEAU : DE_L_ANNEAU) {
        await page.setViewportSize(fenetre);
        const etiquette = `${fenetre.width}x${fenetre.height}`;
        await verifier(page, testInfo, etiquette);
        const releve = await page.evaluate(() => {
          const zone = document.querySelector('[data-application="attente"]');
          const cadre = zone.getBoundingClientRect();
          const rappel = document.querySelector("#rappel-de-recuperation");
          // Le texte RENDU : une boîte par ligne, et non le bloc qui le porte.
          const texte = document.createRange();
          texte.selectNodeContents(document.querySelector("#cycle-description"));
          return {
            zone: cadre.toJSON(),
            // La place du cadran commence sous le bandeau, quand il est là.
            plafond: rappel?.checkVisibility() ? rappel.getBoundingClientRect().bottom : cadre.top,
            lignes: [...texte.getClientRects()].map((ligne) => ligne.toJSON()),
            anneaux: ["::before", "::after"].map((pseudo) => {
              const style = getComputedStyle(zone, pseudo);
              return {
                affiche: style.display !== "none",
                haut: cadre.top + parseFloat(style.top) + parseFloat(style.marginTop),
                gauche: cadre.left + parseFloat(style.left) + parseFloat(style.marginLeft),
                hauteur: parseFloat(style.height),
                largeur: parseFloat(style.width),
              };
            }),
          };
        });
        const affiches = releve.anneaux.filter((anneau) => anneau.affiche);
        if (exigees.some((f) => f.width === fenetre.width && f.height === fenetre.height)) {
          expect(affiches.length, `les deux anneaux sont là à ${etiquette}`).toBe(2);
        } else {
          expect([0, 2], `les deux anneaux, ou aucun, à ${etiquette}`).toContain(affiches.length);
        }
        if (fenetre.width === 390 && fenetre.height === 844) {
          const hauts = new Set(releve.lignes.map((ligne) => Math.round(ligne.top)));
          expect(hauts.size, `la phrase garde trois lignes à ${etiquette}`).toBe(3);
        }
        for (const anneau of affiches) {
          const dit = `à ${etiquette} : ${JSON.stringify({ anneau, zone: releve.zone })}`;
          const { haut, gauche, hauteur, largeur } = anneau;
          expect(haut, `entier en haut ${dit}`).toBeGreaterThanOrEqual(releve.plafond - 0.5);
          expect(haut + hauteur, `entier en bas ${dit}`).toBeLessThanOrEqual(
            releve.zone.bottom + 0.5,
          );
          expect(gauche, `entier à gauche ${dit}`).toBeGreaterThanOrEqual(releve.zone.left - 0.5);
          expect(gauche + largeur, `entier à droite ${dit}`).toBeLessThanOrEqual(
            releve.zone.right + 0.5,
          );
          expect(Math.abs(largeur - hauteur), `rond ${dit}`).toBeLessThanOrEqual(1);
          // Le cercle des GRADUATIONS commence à 94 % du rayon : le texte reste en deçà.
          const rayon = (0.94 * hauteur) / 2;
          const distance = (x, y) =>
            Math.hypot(x - (gauche + largeur / 2), y - (haut + hauteur / 2));
          expect(releve.lignes.length, `la phrase est rendue ${dit}`).toBeGreaterThan(0);
          for (const ligne of releve.lignes) {
            for (const x of [ligne.left, ligne.right]) {
              for (const y of [ligne.top, ligne.bottom]) {
                expect(distance(x, y), `la phrase dans l'anneau ${dit}`).toBeLessThanOrEqual(rayon);
              }
            }
          }
        }
      }
    });
  }
}
