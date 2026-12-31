// #502 : un refus ou la mort du Worker pendant un démarrage dit quoi faire, À L'ÉCRAN — Chromium seul
// (Firefox et WebKit éphémère n'atteignent pas l'étape 4). Les trois cas passent par les chemins réels
// de `outils-du-refus.mjs`, et rougissent sur `main`.

import { chromium } from "@playwright/test";

import { conduiteHumaine } from "../../src/coquille/conduites-du-parcours.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { exigerLaSobriete, expect, surveiller, test, verifier } from "./outils-d-apparence.mjs";
import {
  afficherLeBandeau,
  attendreLaMort,
  demarrerEtRetenir,
  fermerLeMenu,
  jusquALAccueil,
  jusquAuTravailSansFeuille,
  mesurer,
  mourirPendantUneRevocation,
  refuserUnCodeMalRecopie,
  revenirALAccueil,
  servirUnAutreTexte,
  tuerLeWorker,
} from "./outils-du-refus.mjs";

const FENETRES = [
  { width: 1366, height: 768 },
  { width: 1024, height: 600 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 320, height: 568 },
  { width: 683, height: 384 },
  { width: 512, height: 300 },
];
/** Le refus le plus long du catalogue : 390 signes. */
const PLUS_LONG = conduiteHumaine("VAULT_ENVELOPPE_PLEINE");
const TETE = "export function conduiteHumaine(code) {";
const direLePlusLong = (page) =>
  servirUnAutreTexte(
    page,
    "conduites-du-parcours.mjs",
    TETE,
    `${TETE}\n  if (code === "${CODES_REFUS_COQUILLE.workerMort}") return ${JSON.stringify(PLUS_LONG)};`,
  );

test.skip(({ browserName }) => browserName !== "chromium", "l'étape 4 n'existe que sous Chromium");

/** Une page à barres de défilement CLASSIQUES : elles prennent de la largeur, comme sous Windows. */
async function avecBarresClassiques(baseURL, jouer) {
  const navigateur = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const contexte = await navigateur.newContext({ baseURL });
    const releve = await surveiller(contexte);
    const page = await contexte.newPage();
    page.setDefaultTimeout(30_000);
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await jouer(page);
    exigerLaSobriete(releve);
  } finally {
    await navigateur.close();
  }
}

function exigerDansLaFenetre(boite, m, quoi) {
  expect(boite, `${quoi} est affiché`).not.toBeNull();
  expect(boite.top, `${quoi} : haut dans la fenêtre`).toBeGreaterThanOrEqual(0);
  expect(boite.left, `${quoi} : gauche dans la fenêtre`).toBeGreaterThanOrEqual(0);
  expect(boite.right, `${quoi} : droite dans la fenêtre`).toBeLessThanOrEqual(m.largeur);
  expect(boite.bottom, `${quoi} : bas dans la fenêtre`).toBeLessThanOrEqual(m.hauteur);
}

async function exigerLaCoucheDeLaMort(page, signes) {
  for (const fenetre of FENETRES) {
    await page.setViewportSize(fenetre);
    const ou = `à ${fenetre.width}x${fenetre.height}`;
    const m = await mesurer(page);
    expect(m.signes, "la longueur du refus éprouvé").toBe(signes);
    exigerDansLaFenetre(m.refus, m, `le refus ${ou}`);
    exigerDansLaFenetre(m.bouton, m, `« Rouvrir le coffre » ${ou}`);
    expect(m.refus.bottom, `le bouton suit le refus ${ou}`).toBeLessThanOrEqual(m.bouton.top);
    expect(m.refusCoupe, `le refus se lit sans défiler ${ou}`).toBe(false);
    expect(m.refusDecouvert, `rien ne couvre le refus ${ou}`).toBe(true);
    expect(m.boutonDecouvert, `rien ne couvre le bouton ${ou}`).toBe(true);
  }
}

/** De vrais `Tab`, depuis le haut du document : le bouton est atteint, visible, et il rouvre. */
async function exigerLeBoutonAuClavier(page) {
  await page.setViewportSize({ width: 667, height: 375 });
  const bouton = page.locator("#rouvrir-la-coquille");
  await page.locator("#lien-d-evitement").focus();
  for (let appuis = 0; appuis < 40; appuis += 1) {
    if (await bouton.evaluate((noeud) => noeud === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(bouton, "« Rouvrir le coffre » s'atteint par Tab").toBeFocused();
  expect((await mesurer(page)).boutonDecouvert, "atteint, le bouton est à l'écran").toBe(true);
  const recharge = page.waitForEvent("load");
  await page.keyboard.press("Enter");
  await recharge;
}

for (const { nom, signes, preparer } of [
  { nom: "refus servi", signes: 185, preparer: async () => {} },
  { nom: "refus le plus long", signes: 390, preparer: direLePlusLong },
]) {
  test(`#502 (1) : le Worker meurt au démarrage, ${nom} : le refus et « Rouvrir le coffre » sont à l'écran`, async ({
    baseURL,
  }, testInfo) => {
    await avecBarresClassiques(baseURL, async (page) => {
      await preparer(page);
      await jusquAuTravailSansFeuille(page);
      await demarrerEtRetenir(page);
      await expect(page.locator("#rappel-de-recuperation"), "avec le bandeau").toBeVisible();
      await tuerLeWorker(page);
      await attendreLaMort(page);
      await exigerLaCoucheDeLaMort(page, signes);
      await page.emulateMedia({ forcedColors: "active", reducedMotion: "no-preference" });
      await exigerLaCoucheDeLaMort(page, signes);
      await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
      await page.setViewportSize({ width: 667, height: 375 });
      await verifier(page, testInfo, "mort-au-demarrage");
      await exigerLeBoutonAuClavier(page);
    });
  });

  test(`#502 (2) : le Worker meurt pendant une révocation, démarrage en cours, ${nom} : le refus et le bouton sont à l'écran`, async ({
    baseURL,
  }, testInfo) => {
    await avecBarresClassiques(baseURL, async (page) => {
      await preparer(page);
      await jusquALAccueil(page);
      await demarrerEtRetenir(page);
      await mourirPendantUneRevocation(page);
      await exigerLaCoucheDeLaMort(page, signes);
      await page.setViewportSize({ width: 320, height: 568 });
      await verifier(page, testInfo, "mort-pendant-revocation");
      await exigerLeBoutonAuClavier(page);
    });
  });
}

const MAL_RECOPIE = 202;

/** Un vrai code mal recopié ; pour 390 signes, seul le texte servi de sa conduite change. */
async function preparerUnRefusVivant(page, signes) {
  if (signes !== MAL_RECOPIE) {
    await servirUnAutreTexte(
      page,
      "conduites-du-parcours.mjs",
      TETE,
      `${TETE}\n  if (/CODE/.test(code)) return ${JSON.stringify(PLUS_LONG)};`,
    );
  }
  return jusquALAccueil(page, { deuxCodes: true });
}

function exigerLeRefusVivant(m, signes, fenetre, ou) {
  expect(m.signes, "la longueur du refus éprouvé").toBe(signes);
  exigerDansLaFenetre(m.refus, m, `le refus ${ou}`);
  expect(m.refusDecouvert, `rien ne couvre le refus ${ou}`).toBe(true);
  expect(m.barreDecouverte, `la barre de progression reste visible ${ou}`).toBe(true);
  // À 512 × 300, le plus long refus défile dans son cadre : la progression passe d'abord.
  if (fenetre.height > 300 || signes === MAL_RECOPIE) {
    expect(m.refusCoupe, `le refus se lit sans défiler ${ou}`).toBe(false);
  }
}

for (const signes of [MAL_RECOPIE, 390]) {
  test(`#502 (3) : un refus de ${signes} signes naît à l'écran, menu « Coffre » ouvert, sous la progression`, async ({
    baseURL,
  }) => {
    await avecBarresClassiques(baseURL, async (page) => {
      const code = await preparerUnRefusVivant(page, signes);
      // À chaque taille, une séance neuve : le refus NAÎT là, et l'épreuve ne défile ni ne ferme rien.
      for (const fenetre of FENETRES) {
        await page.setViewportSize(fenetre);
        await revenirALAccueil(page);
        await demarrerEtRetenir(page);
        await refuserUnCodeMalRecopie(page, code);
        await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");
        const ou = `menu ouvert, à ${fenetre.width}x${fenetre.height}`;
        const m = await mesurer(page);
        exigerLeRefusVivant(m, signes, fenetre, ou);
        expect(m.avec.barre.bottom, `le refus reste sous la barre ${ou}`).toBeLessThanOrEqual(
          m.refus.top,
        );
        // Revenir corriger le code au clavier : le champ n'est pas caché sous le refus.
        await page.keyboard.press("Shift+Tab");
        await expect(page.locator("#saisie-code-garde")).toBeFocused();
        expect((await mesurer(page)).champAuMilieu, `le champ à corriger se voit ${ou}`).toBe(true);
      }
    });
  });

  test(`#502 (3) : un refus de ${signes} signes, menu refermé, laisse voir la progression et le bandeau, et ne déplace rien`, async ({
    baseURL,
  }, testInfo) => {
    await avecBarresClassiques(baseURL, async (page) => {
      const code = await preparerUnRefusVivant(page, signes);
      await demarrerEtRetenir(page);
      await refuserUnCodeMalRecopie(page, code);
      await page.setViewportSize({ width: 667, height: 375 });
      await verifier(page, testInfo, `refus-vivant-menu-ouvert-${signes}`);
      await fermerLeMenu(page);
      for (const fenetre of FENETRES) {
        await page.setViewportSize(fenetre);
        const ou = `à ${fenetre.width}x${fenetre.height}`;
        const m = await mesurer(page);
        exigerLeRefusVivant(m, signes, fenetre, ou);
        expect(m.carteDecouverte, `la carte d'attente reste visible ${ou}`).toBe(true);
        expect(m.refus.bottom, `le refus s'arrête avant la barre ${ou}`).toBeLessThanOrEqual(
          m.avec.barre.top,
        );
        expect(m.avec, `le refus ne déplace ni le titre ni la barre ${ou}`).toEqual(m.sans);
      }
      await page.setViewportSize({ width: 667, height: 375 });
      await verifier(page, testInfo, `refus-vivant-${signes}`);
      // Aucun chemin connu ne réunit ce refus et le bandeau : le BANDEAU, et lui seul, est affiché ici.
      for (const fenetre of FENETRES) {
        await page.setViewportSize(fenetre);
        await afficherLeBandeau(page);
        const ou = `avec le bandeau, à ${fenetre.width}x${fenetre.height}`;
        const m = await mesurer(page);
        exigerDansLaFenetre(m.refus, m, `le refus ${ou}`);
        expect(m.refusDecouvert, `rien ne couvre le refus ${ou}`).toBe(true);
        expect(m.enregistrerDecouvert, `« Enregistrer mon code » reste visible ${ou}`).toBe(true);
        expect(m.bandeau.bottom, `le refus reste sous le bandeau ${ou}`).toBeLessThanOrEqual(
          m.refus.top,
        );
        expect(m.refus.bottom, `le refus s'arrête avant la barre ${ou}`).toBeLessThanOrEqual(
          m.avec.barre.top,
        );
      }
    });
  });
}
