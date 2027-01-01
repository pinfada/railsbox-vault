// L'APPARENCE des étapes 4 prête à 9, de `forced-colors` et du mouvement non réduit — Chromium seul
// (revue de la PR #216, constats 2, 3, 7, 10, 11).
//
// Les étapes 5 à 9 sont JOUÉES sur la coquille réelle, sans machine virtuelle : verrouiller, rouvrir,
// sauvegarder (refusée : un coffre jamais démarré n'a rien à sauvegarder), restaurer ailleurs (l'écran
// qui l'annonce), récupérer par le code, révoquer, parcours terminé. Chaque écran est vérifié (axe,
// débordement, capture) à 320 et 1024 px, en clair et en sombre. La restauration RÉELLE d'une archive
// exige un premier démarrage : elle n'est pas jouée ici (l'écran « Restaurer une sauvegarde » l'est,
// sur un appareil vierge, dans `parcours.spec.mjs`).
//
// L'étape 4 PRÊTE et le DÉMARRAGE EN COURS sont SIMULÉS : la ligne d'état du cycle est posée par
// l'épreuve, comme le module du cycle de vie la publie. Aucune machine virtuelle ne tourne ici ; la preuve
// réelle de l'étape 4 prête (aide repliée, cadre remonté, focus) reste l'E2E clavier.

import { LIMITES } from "../../src/coquille/limites-de-cette-version.mjs";
import { servirLApplication } from "../support/application-installable.mjs";
import {
  demanderLeCode,
  simulerPremiereReponseRails,
} from "../support/progression-du-parcours.mjs";
import {
  FORME_DU_CODE,
  LONG,
  PHRASE,
  afficherLeCode,
  aucunGroupeSansNom,
  bouton,
  capturer,
  contraste,
  eprouverLaFeuille,
  expect,
  jusquAuTravail,
  ouvrir,
  simulerLigneDuCycle,
  test,
  titre,
  verifier,
  verifierAux,
  verrouillerEtRecharger,
} from "./outils-d-apparence.mjs";

const DEUX_LARGEURS = [320, 1024];
const QUATRE_LARGEURS = [320, 768, 1024, 1440];

async function simulerRailsPret(page) {
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  // Application démarrée : les messages de l'étape vivent dans le panneau du menu « Coffre »
  // (ADR 0043). On l'ouvre pour les lire, puis on le referme : l'application reprend l'écran.
  const menu = page.locator("#menu-du-coffre > summary");
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(page.getByText("L'application est démarrée.", { exact: true })).toBeVisible();
  await expect(page.locator("#parcours-aide")).not.toHaveAttribute("open", "");
  await expect(page.getByText("Aide pour cette étape", { exact: true })).toBeVisible();
  await expect(bouton(page, "Démarrer l'application")).toBeHidden();
  await menu.click();
  await expect(page.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
}

/** Les messages de conduite sont à la taille du texte courant (constat 10). */
async function exigerLaTailleCourante(page, id) {
  const taille = await page.locator(`#${id}`).evaluate((noeud) => getComputedStyle(noeud).fontSize);
  expect(taille, `${id} à la taille du texte courant`).toBe("16px");
}

for (const theme of ["light", "dark"]) {
  test(`${theme} : étape 4 prête (état simulé) puis étapes 5 à 9 jouées, 320 et 1024`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(420_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    const { code, version } = await jusquAuTravail(page);

    // Étape 4 prête : SIMULATION de l'état publié par le cycle, aux quatre largeurs.
    await simulerRailsPret(page);
    await aucunGroupeSansNom(page, "étape 4 prête");
    await exigerLaTailleCourante(page, "parcours-reussite");
    for (const largeur of QUATRE_LARGEURS) {
      await page.setViewportSize({ width: largeur, height: 900 });
      await verifier(page, testInfo, `etape-4-prete-simulee-${largeur}`);
      if (largeur >= 1024) {
        const cadre = await page.locator("#cadre-applicatif").boundingBox();
        expect(cadre.y, "le cadre applicatif remonte près du haut").toBeLessThan(380);
      }
    }
    await simulerLigneDuCycle(page, "cycle:au-repos");

    await bouton(page, "Continuer : Verrouiller et rouvrir").click();
    await expect(titre(page, "Verrouiller votre coffre")).toBeVisible();
    await verifierAux(page, testInfo, "etape-5-verrouiller", DEUX_LARGEURS);

    await verrouillerEtRecharger(page);
    await expect(titre(page, "Rouvrir votre coffre")).toBeVisible(LONG);
    // À la réouverture, la promesse reste, les limites ne reviennent pas (#195, `limitesAffichees`).
    await expect(page.locator("#promesse")).toBeVisible();
    await expect(page.locator("#limites")).toBeHidden();
    await verifierAux(page, testInfo, "etape-5-rouvrir", DEUX_LARGEURS);
    // « J'ai oublié ma phrase » est un bouton actif : son contour doit se voir (constat 11).
    const perdu = await page.locator("#parcours-phrase-perdue").evaluate((noeud) => ({
      bord: getComputedStyle(noeud).borderTopColor,
      fond: getComputedStyle(noeud.closest("main")).backgroundColor,
    }));
    expect(
      contraste(perdu.bord, perdu.fond),
      "contour de « J'ai oublié ma phrase »",
    ).toBeGreaterThanOrEqual(3);

    // L'étape 5 se rouvre par la PHRASE : la feuille est éprouvée depuis l'étape 3 (#239).
    await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(page, "Ouvrir mon coffre").click();
    // Rouvrir ramène à l'application (#610) ; la visite continue par « Continuer ».
    await bouton(page, "Continuer : Sauvegarder votre coffre").click(LONG);
    await expect(titre(page, "Sauvegarder votre coffre")).toBeVisible();
    await verifierAux(page, testInfo, "etape-6-sauvegarder", DEUX_LARGEURS);

    // Sans machine virtuelle, le coffre n'a encore rien à sauvegarder : le refus est l'écran atteint.
    await bouton(page, "Sauvegarder mon coffre").click();
    await expect(page.getByRole("alert")).toContainText("rien à sauvegarder", LONG);
    await exigerLaTailleCourante(page, "parcours-refus");
    await verifierAux(page, testInfo, "etape-6-sauvegarde-refusee", DEUX_LARGEURS);

    await bouton(page, "Continuer : Restaurer sur un autre appareil").click();
    await expect(titre(page, "Restaurer sur un autre appareil")).toBeVisible();
    await verifierAux(page, testInfo, "etape-7-restaurer-ailleurs", DEUX_LARGEURS);
    await bouton(page, "Continuer : Récupérer votre coffre avec le code").click();
    await expect(titre(page, "Récupérer votre coffre avec le code")).toBeVisible();
    await verifierAux(page, testInfo, "etape-8-preparer", DEUX_LARGEURS);

    await verrouillerEtRecharger(page);
    await expect(page.getByLabel("Code de récupération", { exact: true })).toBeVisible(LONG);
    await verifierAux(page, testInfo, "etape-8-recuperer", DEUX_LARGEURS);
    await page
      .getByLabel("Numéro de feuille noté sur votre feuille (facultatif)", { exact: true })
      .fill(version);
    await page.getByLabel("Code de récupération", { exact: true }).fill(code);
    await bouton(page, "Ouvrir mon coffre avec le code").click();
    await bouton(page, "Continuer : Révoquer en urgence").click(LONG);
    await expect(titre(page, "Révoquer en urgence")).toBeVisible();
    await expect(page.locator("#revocation-securite")).toHaveCount(0);
    await verifierAux(page, testInfo, "etape-9-revoquer", DEUX_LARGEURS);
    // Application affichée (état simulé) : l'explication reste dépliée, la révocation est irréversible.
    await simulerLigneDuCycle(page, "cycle:application-demarree");
    await page.locator("#menu-du-coffre > summary").click();
    await expect(page.locator("#parcours-ce-qui-va-se-passer")).toBeVisible();
    await verifierAux(page, testInfo, "etape-9-application-affichee", DEUX_LARGEURS);
    await page.locator("#menu-du-coffre > summary").click();
    await simulerLigneDuCycle(page, "cycle:au-repos");

    await bouton(page, "Révoquer tous les autres moyens d'ouvrir ce coffre").click();
    // Deux temps (#265) : la confirmation se lit et se vérifie avant « Oui ».
    await expect(page.getByRole("group", { name: "Confirmer la révocation" })).toBeVisible();
    await verifierAux(page, testInfo, "etape-9-confirmation", DEUX_LARGEURS);
    await bouton(page, "Oui, révoquer les autres moyens").click();
    await expect(titre(page, "Parcours terminé")).toBeVisible(LONG);
    await verifierAux(page, testInfo, "termine", DEUX_LARGEURS);

    // Après la visite, l'étape 4 est l'accueil : l'application et les gestes du quotidien (#239).
    await bouton(page, "Revenir à mon application").click();
    await expect(titre(page, "Votre application")).toBeVisible();
    // Sur l'accueil (#317), la révocation vit dans un repli « Sécurité » fermé par défaut.
    const repliSecurite = page.locator("#affichage #revocation-securite");
    await expect(repliSecurite).toBeVisible();
    await expect(repliSecurite).not.toHaveAttribute("open", "");
    await expect(page.locator("#revoquer-en-urgence")).toBeHidden();
    await aucunGroupeSansNom(page, "accueil");
    await verifierAux(page, testInfo, "accueil", DEUX_LARGEURS);

    // Application démarrée (état simulé) : « Démarrer » se retire, « Verrouiller » reste accessible
    // au clavier dans le panneau du coffre (#370).
    await simulerLigneDuCycle(page, "cycle:application-demarree");
    await expect(bouton(page, "Démarrer l'application")).toBeHidden();
    const menu = page.locator("#menu-du-coffre > summary");
    await expect(menu).toBeVisible();
    await menu.click();
    const verrouiller = bouton(page, "Verrouiller mon coffre");
    await expect(verrouiller).toBeVisible();
    for (let appuis = 0; appuis < 60; appuis += 1) {
      if (await verrouiller.evaluate((noeud) => noeud === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(verrouiller).toBeFocused();
    await verifierAux(page, testInfo, "accueil-application-demarree", DEUX_LARGEURS);
    await menu.click();
    await simulerLigneDuCycle(page, "cycle:au-repos");
  });
}

test("le rappel reste à portée pendant l'utilisation de Rails, à 320 et 1024 px", async ({
  page,
}, testInfo) => {
  await ouvrir(page);
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(titre(page, "Travailler dans l'application")).toBeVisible({ timeout: 60_000 });
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await simulerPremiereReponseRails(page);
  const rappel = page.locator("#rappel-de-recuperation");
  await expect(
    rappel.getByRole("button", { name: "Enregistrer mon code de récupération" }),
  ).toBeVisible();
  await expect(page.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
  await verifierAux(page, testInfo, "rappel-apres-premier-service", DEUX_LARGEURS);
  await bouton(page, "Enregistrer mon code de récupération").click();
  await expect(titre(page, "Recevoir votre code de récupération")).toBeFocused();
  await expect(page.getByText(/QU'UNE SEULE FOIS/)).toBeVisible();
  await expect(rappel).toBeVisible();
  await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");
});

for (const theme of ["light", "dark"]) {
  test(`${theme} : sauvegarder sans code vérifié mène au code, puis au fichier (#609), 320 et 1024`, async ({
    page,
  }, testInfo) => {
    await servirLApplication(page.context());
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await ouvrir(page);
    await bouton(page, "Commencer").click();
    await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(page, "Créer mon coffre").click();
    await expect(titre(page, "Travailler dans l'application")).toBeVisible(LONG);
    await bouton(page, "Démarrer l'application").click();
    await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, LONG);
    await bouton(page, "Continuer : Verrouiller et rouvrir").click();
    await verrouillerEtRecharger(page);
    await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(page, "Ouvrir mon coffre").click();
    await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, LONG);
    await bouton(page, "Continuer : Sauvegarder votre coffre").click();
    await bouton(page, "Sauvegarder mon coffre").click();

    const annonce = page.locator("#parcours-conseil-recuperation");
    await expect(titre(page, "Recevoir votre code de récupération")).toBeVisible(LONG);
    await expect(titre(page, "Recevoir votre code de récupération")).toBeFocused();
    await expect(annonce).toHaveText(/^Avant de sauvegarder,/);
    await aucunGroupeSansNom(page, "sauvegarde, recevoir le code");
    await verifierAux(page, testInfo, `sauvegarde-recevoir-le-code-${theme}`, DEUX_LARGEURS);
    await bouton(page, "Afficher mon code de récupération").click();
    await expect(page.locator("#feuille-code")).toHaveText(FORME_DU_CODE, LONG);
    const code = (await page.locator("#feuille-code").textContent()).trim();
    await verifierAux(page, testInfo, `sauvegarde-recopier-le-code-${theme}`, DEUX_LARGEURS);
    await bouton(page, "J'ai recopié mon code").click();
    await expect(titre(page, "Vérifier votre code de récupération")).toBeVisible();
    await verifierAux(page, testInfo, `sauvegarde-verrouiller-${theme}`, DEUX_LARGEURS);
    await verrouillerEtRecharger(page);
    const champ = page.getByLabel("Code de récupération", { exact: true });
    await expect(champ).toBeVisible(LONG);
    await expect(annonce).toHaveText(/^Avant de sauvegarder,/);
    await verifierAux(page, testInfo, `sauvegarde-ressaisir-le-code-${theme}`, DEUX_LARGEURS);
    await champ.fill(code);
    await bouton(page, "Ouvrir mon coffre avec le code").click();
    await expect(titre(page, "Sauvegarder votre coffre")).toBeVisible(LONG);
    await expect(annonce).toHaveText(/^Votre code est vérifié/);
    await verifierAux(page, testInfo, `sauvegarde-a-cliquer-${theme}`, DEUX_LARGEURS);
    await bouton(page, "Sauvegarder mon coffre").click();
    await expect(page.locator("#portabilite-etat")).toContainText("sauvegarde-prete", LONG);
    // L'application redémarre seule (#610) ; sans noyau, l'écran dit l'échec ET la sauvegarde faite.
    await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, LONG);
    await verifierAux(page, testInfo, `sauvegarde-faite-${theme}`, DEUX_LARGEURS);
  });
}

test("clair et sombre : « Vérifier votre code » après un rechargement, 320 et 1024", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await afficherLeCode(page);
  await page.reload();
  await expect(titre(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: 60_000 });
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await verifierAux(page, testInfo, `code-verifier-${theme}`, DEUX_LARGEURS);
  }
});

test("forced-colors : bordures et focus visibles à la création, au choix et à l'étape 4 prête (simulée)", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await ouvrir(page);
  const cadre = await page.locator("main").evaluate((noeud) => ({
    style: getComputedStyle(noeud).borderTopStyle,
    largeur: getComputedStyle(noeud).borderTopWidth,
  }));
  expect(cadre.style).toBe("solid");
  expect(parseFloat(cadre.largeur)).toBeGreaterThanOrEqual(1);
  await verifier(page, testInfo, "creation");
  // La SÉQUENCE EXACTE des arrêts au clavier, de l'entrée jusqu'au geste (#195, revue de la PR #332) :
  // le lien d'évitement, le lien des limites, « Commencer ». Un arrêt imprévu avant « Commencer », un
  // arrêt de moins, ou un lien que le clavier n'atteint pas, fait échouer l'épreuve à l'arrêt fautif. À
  // chaque arrêt, le focus est visible en couleurs forcées : un contour d'au moins trois pixels.
  const arrets = [
    page.getByRole("link", { name: "Aller au parcours", exact: true }),
    page.getByRole("link", { name: LIMITES.detail.libelle, exact: true }),
    bouton(page, "Commencer"),
  ];
  for (const [rang, arret] of arrets.entries()) {
    await page.keyboard.press("Tab");
    await expect(arret, `arrêt ${rang + 1} sur ${arrets.length}`).toBeFocused();
    const contourDeLArret = await arret.evaluate((noeud) => ({
      style: getComputedStyle(noeud).outlineStyle,
      largeur: getComputedStyle(noeud).outlineWidth,
    }));
    expect(contourDeLArret.style, `arrêt ${rang + 1} : contour`).not.toBe("none");
    expect(
      parseFloat(contourDeLArret.largeur),
      `arrêt ${rang + 1} : épaisseur`,
    ).toBeGreaterThanOrEqual(3);
  }
  const commencer = arrets.at(-1);
  const contour = await commencer.evaluate((noeud) => ({
    style: getComputedStyle(noeud).outlineStyle,
    largeur: getComputedStyle(noeud).outlineWidth,
    bord: getComputedStyle(noeud).borderTopStyle,
  }));
  expect(contour.style).not.toBe("none");
  expect(parseFloat(contour.largeur)).toBeGreaterThanOrEqual(3);
  expect(contour.bord).toBe("solid");
  await capturer(page, {
    path: `reports/apparence/${testInfo.project.name}-forced-colors-focus.png`,
    fullPage: true,
  });
  await page.keyboard.press("Enter");
  await expect(titre(page, "Choisir comment l'ouvrir")).toBeVisible();
  await verifier(page, testInfo, "choix");
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await demanderLeCode(page);
  await bouton(page, "Afficher mon code de récupération").click({ timeout: 60_000 });
  await expect(page.locator("#feuille-code")).toHaveText(FORME_DU_CODE);
  const code = (await page.locator("#feuille-code").textContent()).trim();
  await eprouverLaFeuille(page, code);
  await simulerRailsPret(page);
  await aucunGroupeSansNom(page, "étape 4 prête, forced-colors");
  await verifier(page, testInfo, "etape-4-prete-simulee");
});

test("mouvement non réduit : la barre indéterminée du démarrage est visible et animée (état simulé)", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:demarrage-en-cours");
  const barre = page.locator("#parcours-progression");
  await expect(barre).toBeVisible();
  await expect(page.locator("#parcours-attente")).toContainText("Démarrage en cours");
  await exigerLaTailleCourante(page, "parcours-attente");
  const rendu = await barre.evaluate((noeud) => ({
    indeterminee: noeud.matches(":indeterminate"),
    apparence: getComputedStyle(noeud).appearance,
  }));
  expect(rendu.indeterminee).toBe(true);
  // Sous `reduce`, la feuille retire l'apparence native (barre pleine) ; ici, elle doit rester.
  expect(rendu.apparence).not.toBe("none");
  await verifier(page, testInfo, "demarrage-simule-barre");
  await simulerLigneDuCycle(page, "cycle:au-repos");
});
