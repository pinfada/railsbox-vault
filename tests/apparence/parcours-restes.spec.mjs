// Les RESTES du parcours, sur la coquille réelle sans machine virtuelle — Chromium seul (#266 m7, B2-4,
// B2-7). Chaque épreuve est née rouge, sur `main`, avant le correctif.

import { inflateSync } from "node:zlib";

import { chromium } from "@playwright/test";

import {
  LONG,
  PHRASE,
  afficherLeCode,
  bouton,
  contraste,
  eprouverLaFeuille,
  exigerLaSobriete,
  expect,
  jusquAuTravail,
  ouvrir,
  simulerLigneDuCycle,
  surveiller,
  test,
  titre,
  verifier,
  verrouillerEtRecharger,
} from "./outils-d-apparence.mjs";
import { exigerAucuneAlerteAvecTexte } from "../support/alertes.mjs";
import { simulerPremiereReponseRails } from "../support/progression-du-parcours.mjs";

test("m7 : avant tout démarrage, la plaque des gestes de l'étape 4 reste à la largeur des autres écrans", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await jusquAuTravail(page);
  await expect(titre(page, "Travailler dans l'application")).toBeVisible();
  // Depuis l'ADR 0051, la scène occupe la fenêtre ; ce qui ne doit pas s'élargir à vide est la
  // plaque des gestes, mesurée sur la section qui porte « Démarrer l'application ».
  // Deux mesures : la plaque elle-même, que peint `main::before`, et la section qu'elle porte. La
  // première seule voit un décor qui s'élargirait sans que son contenu bouge.
  const largeurDeLaPlaque = await page
    .locator("main")
    .evaluate((main) => Number.parseFloat(getComputedStyle(main, "::before").width));
  expect(Number.isFinite(largeurDeLaPlaque), "la plaque est peinte").toBe(true);
  expect(largeurDeLaPlaque, "la plaque ne s'élargit pas à vide").toBeLessThanOrEqual(520);
  const gestes = await page.locator("#cycle").boundingBox();
  expect(gestes.width, "la moitié droite d'une plaque de 1024 px serait vide").toBeLessThanOrEqual(
    520,
  );
});

for (const largeur of [360, 1280]) {
  test(`B2-4 (${largeur} px) : « Ouvrir mon coffre avec le code » ne bouge pas, code incomplet, faux ou juste`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const { code } = await afficherLeCode(page);
    await bouton(page, "J'ai recopié mon code").click();
    await verrouillerEtRecharger(page);
    const champ = page.getByLabel("Code de récupération", { exact: true });
    await expect(champ).toBeVisible({ timeout: 60_000 });
    const ouvrir = bouton(page, "Ouvrir mon coffre avec le code");
    const y = async () =>
      Math.round((await ouvrir.boundingBox()).y + (await page.evaluate(() => scrollY)));
    const depart = await y();
    const faux = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
    for (const saisie of [code.slice(0, 20), faux, code, "", faux]) {
      await champ.fill(saisie);
      await page.waitForTimeout(250);
      expect(await y(), `bouton après « ${saisie.slice(0, 8)}… »`).toBe(depart);
    }
  });
}

test("B2-7 : un numéro de feuille qui n'en est pas un se dit au champ, avant le clic", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 900 });
  const feuille = await afficherLeCode(page);
  await eprouverLaFeuille(page, feuille.code);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await expect(titre(page, "Rouvrir votre coffre")).toBeVisible(LONG);
  const ancre = page.getByLabel("Numéro de feuille noté sur votre feuille (facultatif)", {
    exact: true,
  });
  // La phrase, tapée dans le champ du numéro : l'erreur que la recette a vue.
  await ancre.fill(PHRASE);
  await expect(ancre).toHaveAttribute("aria-invalid", "true");
  const decrit = (await ancre.getAttribute("aria-describedby")) ?? "";
  expect(decrit).not.toBe("");
  const message = page.locator(`#${decrit.split(" ")[0]}`);
  await expect(message).toBeVisible();
  await expect(message).toContainText("numéro de feuille");
  await expect(message).toContainText("chiffres");
  await expect(message).not.toContainText("version");
  // Corrigé, le message s'efface et le champ n'est plus marqué.
  await ancre.fill("2");
  await expect(ancre).not.toHaveAttribute("aria-invalid", "true");
  await expect(message).toBeHidden();
  // Vide : un choix, pas une erreur.
  await ancre.fill("");
  await expect(ancre).not.toHaveAttribute("aria-invalid", "true");
});

test("m11 : un refus du parcours est dit à la console par son code, sans la valeur refusée", async ({
  page,
}) => {
  const avertissements = [];
  page.on("console", (message) => {
    if (message.type() === "warning") avertissements.push(message.text());
  });
  const feuille = await afficherLeCode(page);
  await eprouverLaFeuille(page, feuille.code);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await expect(titre(page, "Rouvrir votre coffre")).toBeVisible(LONG);
  const fausse = "une mauvaise phrase tout autre";
  await page.getByLabel("Votre phrase", { exact: true }).fill(fausse);
  await bouton(page, "Ouvrir mon coffre").click();
  await expect(page.locator("#parcours-refus")).not.toBeEmpty({ timeout: 60_000 });
  const refus = avertissements.filter((texte) => /VAULT_[A-Z0-9_]+/.test(texte));
  expect(refus, "le code du refus est à la console").toHaveLength(1);
  expect(refus[0]).toMatch(/^\[RailsBox Vault\] refus : VAULT_/);
  for (const texte of avertissements) {
    expect(texte).not.toContain(fausse);
    expect(texte).not.toContain(feuille.code);
  }
});

test("la description accessible du champ de la phrase, à la réouverture, est celle de la réouverture", async ({
  page,
}) => {
  const feuille = await afficherLeCode(page);
  await eprouverLaFeuille(page, feuille.code);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await expect(titre(page, "Rouvrir votre coffre")).toBeVisible(LONG);
  const champ = page.getByLabel("Votre phrase", { exact: true });
  await expect(champ).toHaveAccessibleDescription(
    "Saisissez la phrase utilisée lors de la création du coffre.",
  );
  await expect(page.locator("#phrase-aide")).toBeEmpty();
});

// --- #302 : ce que l'ADR 0043 garantit à une personne au clavier, application démarrée (simulée) ---
//
// « Reprise MVP — lot 3 » est rouge depuis `857d210` sur deux épreuves E2E (`parcours-clavier`,
// `parcours-utilisateur`). Ces deux épreuves-ci jouent, SANS machine virtuelle, la même exigence que
// les E2E, au niveau où elle se prouve : la ligne d'état du cycle est posée comme le cycle la publie.

/** Tab jusqu'à la cible, sans focus forcé ni clic ; faux si elle n'est pas atteinte. */
async function atteintAuClavier(page, cible, essais = 80) {
  for (let i = 0; i < essais; i += 1) {
    if (await cible.evaluate((n) => n === n.ownerDocument.activeElement)) return true;
    await page.keyboard.press("Tab");
  }
  return false;
}

test("#302 : application démarrée, « Aide pour cette étape » s'atteint et se bascule au clavier par le menu « Coffre »", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  const aide = page.locator("#parcours-aide > summary");
  const menu = page.locator("#menu-du-coffre > summary");
  // ADR 0043, Conséquences : menu fermé, le panneau est hors de l'ordre de tabulation.
  expect(await atteintAuClavier(page, aide, 40), "menu fermé : l'aide est hors de portée").toBe(
    false,
  );
  // Le menu « Coffre » est, lui, dans la barre : il s'atteint au clavier et ouvre le panneau.
  expect(await atteintAuClavier(page, menu), "le menu « Coffre » s'atteint au clavier").toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");
  expect(await atteintAuClavier(page, aide), "menu ouvert : l'aide s'atteint au clavier").toBe(
    true,
  );
  await page.keyboard.press("Enter");
  await expect(page.locator("#parcours-aide")).toHaveAttribute("open", "");
  await expect(page.locator("#parcours-attente-annoncee")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("#parcours-aide")).not.toHaveAttribute("open", "");
});

test("#302 : application démarrée, une région d'alerte vide est hors de l'écran, un refus s'y montre", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  // Vide : aucune alerte n'est annoncée ni montrée (le panneau est `visibility: hidden`, ADR 0043).
  await expect(page.locator('[role="alert"]:not(:empty)')).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Un refus s'écrit dans la même région et paraît en bandeau, menu fermé : il n'est jamais perdu.
  await page.locator("#portabilite-etat").evaluate((noeud) => {
    noeud.textContent = "portabilite:sauvegarde-refusee:VAULT_COQUILLE_APPLICATION_NON_INSTALLEE";
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).not.toBeEmpty();
});

test("#302 : application démarrée, « Où suis-je ? » se lit par le menu « Coffre », et résume les neuf étapes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  const ouSuisJe = page.getByText("Où suis-je ?", { exact: true });
  await expect(ouSuisJe, "menu fermé : le panneau est caché").toBeHidden();
  await page.locator("#menu-du-coffre > summary").click();
  await ouSuisJe.click();
  await expect(page.getByRole("listitem")).toHaveCount(9);
});

test("#302 : le contrôle « aucune alerte » exige la région #parcours-refus, vide et en role=alert", async ({
  page,
}) => {
  expect.configure({ timeout: 1_500 });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:demarrage-en-cours");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  // La région est cachée (panneau `visibility: hidden`) : le rôle ne la trouve pas, le contrôle la lit.
  await expect(page.getByRole("alert")).toHaveCount(0);
  await exigerAucuneAlerteAvecTexte(page);
  // Mutants : la région retirée, son rôle retiré, son contenu écrit — chacun doit faire échouer le contrôle.
  const mutants = {
    "région retirée": () => document.getElementById("parcours-refus").remove(),
    "role retiré": () => document.getElementById("parcours-refus").removeAttribute("role"),
    "texte écrit": () => {
      document.getElementById("parcours-refus").textContent = "Un refus";
    },
  };
  for (const [nom, mutant] of Object.entries(mutants)) {
    await page.reload();
    await expect(page.locator("#parcours-refus")).toHaveCount(1);
    await page.evaluate(mutant);
    await expect(exigerAucuneAlerteAvecTexte(page), nom).rejects.toThrow();
  }
});

// --- #370 : barre du coffre compacte, gestes réunis dans le panneau, lien sans recouvrement ------

test("#370 : barre compacte, gestes accessibles au clavier dans le panneau aux différentes largeurs sans recharger l'application, et lien sans recouvrement", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await jusquAuTravail(page);
  await simulerLigneDuCycle(page, "cycle:application-demarree");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");

  // Repère sur le cadre applicatif : il ne doit jamais être déplacé ni rechargé.
  await page.evaluate(() => {
    const iframe = document.querySelector("#cadre-applicatif iframe");
    globalThis.__cadreOrigine = iframe;
    globalThis.__rechargementsCadre = 0;
    iframe?.addEventListener("load", () => {
      globalThis.__rechargementsCadre += 1;
    });
  });

  const gestes = [
    page.locator("#sauvegarder-le-coffre"),
    page.locator("#verrouiller-le-coffre"),
    page.locator("#parcours-continuer"),
  ];
  const menu = page.locator("#menu-du-coffre > summary");
  const lienPanneau = page.getByRole("link", { name: "Aller au panneau du coffre", exact: true });

  for (const largeur of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.evaluate(() => document.activeElement?.blur?.());

    // Barre compacte : aucun des gestes n'est dans l'en-tête.
    await expect(
      page
        .locator("header.entete-du-coffre")
        .locator("#sauvegarder-le-coffre, #verrouiller-le-coffre, #parcours-continuer"),
      `aucun geste dans la barre à ${largeur} px`,
    ).toHaveCount(0);

    // Menu fermé : les gestes sont cachés.
    for (const geste of gestes) {
      await expect(geste, `geste caché menu fermé à ${largeur} px`).toBeHidden();
    }

    // Ouverture au clavier par le menu « Coffre ».
    expect(await atteintAuClavier(page, menu), `menu atteint au clavier à ${largeur} px`).toBe(
      true,
    );
    await page.keyboard.press("Enter");
    await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");

    // Les gestes sont réunis dans #gestes-du-panneau, visibles et atteignables au clavier.
    await expect(
      page.locator("#gestes-du-panneau > button"),
      `trois gestes dans le panneau à ${largeur} px`,
    ).toHaveCount(3);
    for (const geste of gestes) {
      await expect(geste, `geste visible dans le panneau à ${largeur} px`).toBeVisible();
    }

    // Le lien « Aller au panneau du coffre » est visible et ne recouvre pas le panneau.
    await expect(lienPanneau, `lien visible à ${largeur} px`).toBeVisible();
    const boites = await page.evaluate(() => {
      const lire = (selecteur) => {
        const rect = document.querySelector(selecteur).getBoundingClientRect();
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          bottom: rect.bottom,
        };
      };
      return {
        conteneurLien: lire("#menu-du-coffre > p"),
        lien: lire("#menu-du-coffre a"),
        parcours: lire("#parcours"),
        titre: lire("#parcours-titre"),
        panneau: lire("#gestes-du-panneau"),
      };
    });
    expect(
      boites.conteneurLien.bottom,
      `le conteneur du lien ne recouvre pas #parcours à ${largeur} px`,
    ).toBeLessThanOrEqual(boites.parcours.y + 0.5);
    expect(
      boites.lien.bottom,
      `le lien ne recouvre pas le titre du panneau à ${largeur} px`,
    ).toBeLessThanOrEqual(boites.titre.y + 0.5);
    expect(
      boites.conteneurLien.bottom,
      `le conteneur du lien ne recouvre pas #gestes-du-panneau à ${largeur} px`,
    ).toBeLessThanOrEqual(boites.panneau.y + 0.5);

    // Atteignabilité clavier du lien puis des gestes dans le panneau.
    expect(
      await atteintAuClavier(page, lienPanneau),
      `lien atteint au clavier à ${largeur} px`,
    ).toBe(true);
    for (const geste of gestes) {
      expect(await atteintAuClavier(page, geste), `geste atteint au clavier à ${largeur} px`).toBe(
        true,
      );
    }

    if (largeur === 320 || largeur === 1024) {
      await verifier(page, testInfo, `barre-compacte-panneau-ouvert-${largeur}`);
    }

    // Le lien reste utilisable : il mène au titre du panneau.
    await lienPanneau.click();
    await expect(page.locator("#parcours-titre")).toBeFocused();

    // Refermeture du menu avant la largeur suivante.
    await menu.click();
    await expect(page.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
  }

  // L'application ne s'est jamais rechargée.
  const etatCadre = await page.evaluate(() => ({
    memeNoeud: document.querySelector("#cadre-applicatif iframe") === globalThis.__cadreOrigine,
    rechargements: globalThis.__rechargementsCadre,
  }));
  expect(etatCadre.memeNoeud, "le cadre applicatif n'a pas été déplacé ni remplacé").toBe(true);
  expect(etatCadre.rechargements, "l'application ne s'est pas rechargée").toBe(0);
});

// --- #445 / #484 : au démarrage, bandeau, titre, barre et carte d'attente sans recouvrement ------

test("#445 / #484 : au démarrage, bandeau, titre, barre de progression et carte d'attente ne se recouvrent pas", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await ouvrir(page);
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(titre(page, "Travailler dans l'application")).toBeVisible({ timeout: 60_000 });

  await simulerLigneDuCycle(page, "cycle:demarrage-en-cours");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await expect(page.locator("#cycle-description")).toContainText(
    "Votre application démarre sur cet appareil",
  );
  await expect(page.locator("#parcours-progression")).toBeVisible();
  await expect(page.locator("#parcours-attente")).toBeVisible();
  await expect(page.locator("#parcours-attente")).not.toBeEmpty();

  const bandeau = page.locator("#rappel-de-recuperation");
  const boutonBandeau = bandeau.locator("#parcours-enregistrer-code");
  await expect(bandeau).toBeVisible();
  await expect(bandeau).toContainText(
    "Tant que vous n'avez pas enregistré et vérifié votre code de récupération",
  );

  const fenetres = [
    { width: 2133, height: 987 },
    { width: 1366, height: 768 },
    { width: 1024, height: 600 },
    { width: 844, height: 390 },
    { width: 667, height: 375 },
    { width: 320, height: 568 },
    { width: 320, height: 900 },
    { width: 768, height: 900 },
    { width: 1024, height: 900 },
    { width: 1440, height: 900 },
  ];

  const chevauchent = (a, b) =>
    a.left < b.right - 0.5 &&
    a.right > b.left + 0.5 &&
    a.top < b.bottom - 0.5 &&
    a.bottom > b.top + 0.5;

  const verifierEtat = async (etat) => {
    for (const fenetre of fenetres) {
      await page.setViewportSize(fenetre);
      const etiquette = `${etat}-${fenetre.width}x${fenetre.height}`;
      await verifier(page, testInfo, `demarrage-avec-bandeau-${etiquette}`);

      const boites = await page.evaluate(() => {
        const lire = (element) => {
          const r = element.getBoundingClientRect();
          return {
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
          };
        };
        const espace = document.querySelector('[data-bloc="espace-de-travail"]');
        const rectEspace = espace.getBoundingClientRect();
        const lirePseudo = (pseudo) => {
          const s = getComputedStyle(espace, pseudo);
          if (s.display === "none") return null;
          const top = rectEspace.top + parseFloat(s.top) + parseFloat(s.marginTop);
          const left = rectEspace.left + parseFloat(s.left) + parseFloat(s.marginLeft);
          const width = parseFloat(s.width);
          const height = parseFloat(s.height);
          if (!(width > 0 && height > 0)) return null;
          return { top, bottom: top + height, left, right: left + width, width, height };
        };
        const elBandeau = document.querySelector("#rappel-de-recuperation");
        const styleBandeau = getComputedStyle(elBandeau);
        const texteBandeau = elBandeau.querySelector("p");
        const styleTexte = getComputedStyle(texteBandeau);
        return {
          bandeau: lire(elBandeau),
          bandeauCoupe:
            elBandeau.scrollHeight > elBandeau.clientHeight + 1 ||
            elBandeau.scrollWidth > elBandeau.clientWidth + 1 ||
            texteBandeau.scrollHeight > texteBandeau.clientHeight + 1 ||
            texteBandeau.scrollWidth > texteBandeau.clientWidth + 1 ||
            styleBandeau.overflowY === "hidden" ||
            styleTexte.textOverflow === "ellipsis",
          titre: lire(document.querySelector("#cycle-description")),
          barre: lire(document.querySelector("#parcours-progression")),
          carte: lire(document.querySelector("#parcours-attente")),
          anneauExterne: lirePseudo("::before"),
          anneauInterne: lirePseudo("::after"),
        };
      });

      expect(boites.bandeauCoupe, `le texte du bandeau ne doit pas être coupé à ${etiquette}`).toBe(
        false,
      );
      expect(
        chevauchent(boites.bandeau, boites.titre),
        `le bandeau recouvre le titre à ${etiquette} (bandeau: ${JSON.stringify(boites.bandeau)}, titre: ${JSON.stringify(boites.titre)})`,
      ).toBe(false);
      expect(
        boites.bandeau.bottom,
        `le bandeau doit être au-dessus du titre à ${etiquette}`,
      ).toBeLessThanOrEqual(boites.titre.top + 0.5);
      if (fenetre.height > 580) {
        expect(
          boites.anneauExterne,
          `l'anneau externe doit être visible à ${etiquette}`,
        ).not.toBeNull();
        expect(
          boites.anneauInterne,
          `l'anneau interne doit être visible à ${etiquette}`,
        ).not.toBeNull();
      }
      if (boites.anneauExterne) {
        expect(
          chevauchent(boites.bandeau, boites.anneauExterne),
          `le bandeau recouvre l'anneau externe à ${etiquette} (bandeau: ${JSON.stringify(boites.bandeau)}, anneau: ${JSON.stringify(boites.anneauExterne)})`,
        ).toBe(false);
      }
      if (boites.anneauInterne) {
        expect(
          chevauchent(boites.bandeau, boites.anneauInterne),
          `le bandeau recouvre l'anneau interne à ${etiquette} (bandeau: ${JSON.stringify(boites.bandeau)}, anneau: ${JSON.stringify(boites.anneauInterne)})`,
        ).toBe(false);
      }
      expect(
        chevauchent(boites.titre, boites.barre),
        `le titre recouvre la barre de progression à ${etiquette} (titre: ${JSON.stringify(boites.titre)}, barre: ${JSON.stringify(boites.barre)})`,
      ).toBe(false);
      expect(
        boites.titre.bottom,
        `le titre doit être au-dessus de la barre de progression à ${etiquette}`,
      ).toBeLessThanOrEqual(boites.barre.top + 0.5);
      expect(
        chevauchent(boites.barre, boites.carte),
        `la barre de progression recouvre la carte d'attente à ${etiquette} (barre: ${JSON.stringify(boites.barre)}, carte: ${JSON.stringify(boites.carte)})`,
      ).toBe(false);
      expect(
        boites.barre.bottom,
        `la barre de progression doit être au-dessus de la carte d'attente à ${etiquette}`,
      ).toBeLessThanOrEqual(boites.carte.top + 0.5);
    }
  };

  await expect(boutonBandeau).toBeHidden();
  await verifierEtat("sans-bouton");

  await simulerPremiereReponseRails(page);
  await expect(boutonBandeau).toBeVisible();
  await verifierEtat("avec-bouton");

  // Mode clair : aucune régression d'accessibilité ni de géométrie aux petites fenêtres.
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const fenetre of [
    { width: 1366, height: 768 },
    { width: 667, height: 375 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(fenetre);
    const etiquette = `clair-${fenetre.width}x${fenetre.height}`;
    await verifier(page, testInfo, `demarrage-avec-bandeau-${etiquette}`);
    const boites = await page.evaluate(() => {
      const lire = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        bandeau: lire("#rappel-de-recuperation"),
        titre: lire("#cycle-description"),
        barre: lire("#parcours-progression"),
        carte: lire("#parcours-attente"),
      };
    });
    expect(chevauchent(boites.bandeau, boites.titre), `bandeau/titre à ${etiquette}`).toBe(false);
    expect(chevauchent(boites.titre, boites.barre), `titre/barre à ${etiquette}`).toBe(false);
    expect(chevauchent(boites.barre, boites.carte), `barre/carte à ${etiquette}`).toBe(false);
  }

  // Zoom 200 % (fenêtre divisée par deux) et grossissement des polices à 200 % : aucun recouvrement ni défilement horizontal.
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const fenetre of [
    { width: 683, height: 384 },
    { width: 512, height: 300 },
  ]) {
    await page.setViewportSize(fenetre);
    const etiquette = `zoom-fenetre-200-${fenetre.width}x${fenetre.height}`;
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `aucun défilement horizontal à ${etiquette}`,
    ).toBeLessThanOrEqual(fenetre.width);
    const boites = await page.evaluate(() => {
      const lire = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        bandeau: lire("#rappel-de-recuperation"),
        titre: lire("#cycle-description"),
        barre: lire("#parcours-progression"),
        carte: lire("#parcours-attente"),
      };
    });
    expect(chevauchent(boites.bandeau, boites.titre), `bandeau/titre à ${etiquette}`).toBe(false);
    expect(chevauchent(boites.titre, boites.barre), `titre/barre à ${etiquette}`).toBe(false);
    expect(chevauchent(boites.barre, boites.carte), `barre/carte à ${etiquette}`).toBe(false);
  }
  await page.evaluate(() => {
    for (const selecteur of [
      "#rappel-de-recuperation p",
      "#rappel-de-recuperation button",
      "#cycle-description",
      "#parcours-attente",
    ]) {
      const el = document.querySelector(selecteur);
      if (!el) continue;
      const taille = parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = `${taille * 2}px`;
    }
  });
  for (const fenetre of [
    { width: 1366, height: 768 },
    { width: 844, height: 390 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(fenetre);
    const etiquette = `zoom200-${fenetre.width}x${fenetre.height}`;
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `aucun défilement horizontal à ${etiquette}`,
    ).toBeLessThanOrEqual(fenetre.width);
    const boites = await page.evaluate(() => {
      const lire = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      return {
        bandeau: lire("#rappel-de-recuperation"),
        titre: lire("#cycle-description"),
        barre: lire("#parcours-progression"),
        carte: lire("#parcours-attente"),
      };
    });
    expect(chevauchent(boites.bandeau, boites.titre), `bandeau/titre à ${etiquette}`).toBe(false);
    expect(boites.bandeau.bottom, `bandeau au-dessus du titre à ${etiquette}`).toBeLessThanOrEqual(
      boites.titre.top + 0.5,
    );
    expect(chevauchent(boites.titre, boites.barre), `titre/barre à ${etiquette}`).toBe(false);
    expect(boites.titre.bottom, `titre au-dessus de la barre à ${etiquette}`).toBeLessThanOrEqual(
      boites.barre.top + 0.5,
    );
    expect(chevauchent(boites.barre, boites.carte), `barre/carte à ${etiquette}`).toBe(false);
    expect(boites.barre.bottom, `barre au-dessus de la carte à ${etiquette}`).toBeLessThanOrEqual(
      boites.carte.top + 0.5,
    );
  }
});

test("#484 : mouvement activé, barres classiques visibles, l'anneau ne fait ni défiler ni sauter l'écran", async () => {
  const navigateur = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const contexte = await navigateur.newContext();
    const releve = await surveiller(contexte);
    const page = await contexte.newPage();
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "no-preference" });
    await ouvrir(page);
    await bouton(page, "Commencer").click();
    await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
    await bouton(page, "Créer mon coffre").click();
    await expect(titre(page, "Travailler dans l'application")).toBeVisible({ timeout: 60_000 });

    await simulerLigneDuCycle(page, "cycle:demarrage-en-cours");
    await expect(page.locator("#parcours-enregistrer-code")).toBeHidden();
    await expect(page.locator("#parcours-progression")).toBeVisible();
    await expect(page.locator("#parcours-attente")).not.toBeEmpty();

    const fenetres = [
      { width: 1366, height: 768 },
      { width: 1024, height: 600 },
      { width: 844, height: 390 },
      { width: 667, height: 375 },
      { width: 320, height: 568 },
      { width: 768, height: 900 },
      { width: 1024, height: 900 },
      { width: 1440, height: 900 },
    ];

    const mesurerA = async (tempsMs) =>
      page.evaluate((t) => {
        for (const animation of document.getAnimations({ subtree: true })) {
          animation.pause();
          animation.currentTime = t;
        }
        const main = document.querySelector("main");
        const titreEl = document.querySelector("#cycle-description");
        const carteEl = document.querySelector("#parcours-attente");
        return {
          scrollHeightDoc: document.documentElement.scrollHeight,
          clientHeightDoc: document.documentElement.clientHeight,
          scrollHeightMain: main.scrollHeight,
          clientHeightMain: main.clientHeight,
          titreX: Math.round(titreEl.getBoundingClientRect().x * 10) / 10,
          carteBottom: Math.round(carteEl.getBoundingClientRect().bottom * 10) / 10,
        };
      }, tempsMs);

    const verifierFenetres = async (etat) => {
      for (const fenetre of fenetres) {
        await page.setViewportSize(fenetre);
        const etiquette = `${etat}-${fenetre.width}x${fenetre.height}`;
        const a0 = await mesurerA(0);
        const a325 = await mesurerA(325);

        expect(a325.scrollHeightDoc, `scrollHeight document stable à ${etiquette}`).toBe(
          a0.scrollHeightDoc,
        );
        expect(a325.scrollHeightMain, `scrollHeight main stable à ${etiquette}`).toBe(
          a0.scrollHeightMain,
        );
        expect(a325.titreX, `position horizontale du titre stable à ${etiquette}`).toBe(a0.titreX);
        expect(
          a0.scrollHeightMain,
          `pas de barre de défilement fantôme sur main à ${etiquette}`,
        ).toBeLessThanOrEqual(a0.clientHeightMain + 1);
        expect(
          a0.scrollHeightDoc,
          `pas de défilement inutile sur le document à ${etiquette}`,
        ).toBeLessThanOrEqual(a0.clientHeightDoc + 1);
        expect(
          a0.carteBottom,
          `la carte d'attente tient dans la fenêtre à ${etiquette}`,
        ).toBeLessThanOrEqual(fenetre.height + 0.5);
      }
    };

    await verifierFenetres("sans-bouton");

    await simulerPremiereReponseRails(page);
    await expect(page.locator("#parcours-enregistrer-code")).toBeVisible();
    await verifierFenetres("avec-bouton");

    // R1 : après un défilement réel (molette) au démarrage, le panneau du menu s'ouvre en haut sans couper son titre.
    await page.setViewportSize({ width: 667, height: 300 });
    await page.mouse.move(333, 200);
    await page.mouse.wheel(0, 200);
    await expect
      .poll(() => page.evaluate(() => window.scrollY + document.querySelector("main").scrollTop), {
        message: "le démarrage a réellement défilé avant d'ouvrir le menu",
      })
      .toBeGreaterThan(0);
    await page.locator("#menu-du-coffre > summary").click();
    await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");
    const panneau = await page.evaluate(() => {
      const main = document.querySelector("main");
      const h2 = document.querySelector("#parcours-titre");
      return {
        scrollTop: main.scrollTop,
        mainTop: main.getBoundingClientRect().top,
        titreTop: h2.getBoundingClientRect().top,
      };
    });
    expect(panneau.titreTop, "le titre du panneau n'est pas coupé en haut").toBeGreaterThanOrEqual(
      panneau.mainTop - 0.5,
    );

    exigerLaSobriete(releve);
    await contexte.close();
  } finally {
    await navigateur.close();
  }
});

// --- #496 : écran de démarrage — refus, menu « Coffre » et couleurs forcées ----------------------

const FENETRES_DEMARRAGE = [
  { width: 1366, height: 768 },
  { width: 1024, height: 600 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 320, height: 568 },
];

const FENETRES_DEMARRAGE_ET_ZOOM = [...FENETRES_DEMARRAGE, { width: 683, height: 384 }];

const chevauchentBoites = (a, b) =>
  a.left < b.right - 0.5 &&
  a.right > b.left + 0.5 &&
  a.top < b.bottom - 0.5 &&
  a.bottom > b.top + 0.5;

async function demarrerAvecBandeauEtBouton(page) {
  await ouvrir(page);
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(titre(page, "Travailler dans l'application")).toBeVisible({ timeout: 60_000 });
  await simulerLigneDuCycle(page, "cycle:demarrage-en-cours");
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await simulerPremiereReponseRails(page);
  await expect(page.locator("#parcours-enregistrer-code")).toBeVisible();
  await expect(page.locator("#parcours-progression")).toBeVisible();
  await expect(page.locator("#parcours-attente")).not.toBeEmpty();
}

test("#496 (1) : refus sans bouton pendant un démarrage vivant, progression visible, entier dans la fenêtre et sans saut", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await demarrerAvecBandeauEtBouton(page);

  // Mesure avant le refus à 1366×768 pour contrôler le saut du titre et de la barre (B1).
  await page.setViewportSize({ width: 1366, height: 768 });
  const avant = await page.evaluate(() => ({
    titreY: document.querySelector("#cycle-description").getBoundingClientRect().top,
    barreY: document.querySelector("#parcours-progression").getBoundingClientRect().top,
  }));

  // Chemin réel qui écrit #parcours-refus pendant un démarrage vivant (observateurs-du-parcours.mjs:250).
  await page.evaluate(() => {
    document.getElementById("coquille-etat").textContent = "coquille:erreur";
  });

  const refus = page.locator("#parcours-refus");
  await expect(refus).toBeVisible();
  await expect(refus).not.toBeEmpty();
  await expect(page.locator("#rouvrir-la-coquille")).toBeHidden();

  const apres = await page.evaluate(() => ({
    titreY: document.querySelector("#cycle-description").getBoundingClientRect().top,
    barreY: document.querySelector("#parcours-progression").getBoundingClientRect().top,
  }));
  expect(
    Math.abs(apres.titreY - avant.titreY),
    `le titre ne saute pas plus que sur main à 1366×768 (avant=${avant.titreY}, après=${apres.titreY})`,
  ).toBeLessThanOrEqual(8);
  expect(
    Math.abs(apres.barreY - avant.barreY),
    `la barre ne saute pas plus que sur main à 1366×768 (avant=${avant.barreY}, après=${apres.barreY})`,
  ).toBeLessThanOrEqual(16);

  const verifierFenetres = async (prefixe, avecBandeau) => {
    for (const fenetre of FENETRES_DEMARRAGE_ET_ZOOM) {
      await page.setViewportSize(fenetre);
      await page.evaluate(() => {
        document.activeElement?.blur?.();
        window.scrollTo(0, 0);
      });
      const etiquette = `${prefixe}-${fenetre.width}x${fenetre.height}`;
      await verifier(page, testInfo, `demarrage-refus-${etiquette}`);

      const boites = await page.evaluate(() => {
        const lire = (sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return {
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
          };
        };
        const elRefus = document.querySelector("#parcours-refus");
        const styleRefus = getComputedStyle(elRefus);
        return {
          innerHeight: window.innerHeight,
          bandeau: lire("#rappel-de-recuperation"),
          titre: lire("#cycle-description"),
          barre: lire("#parcours-progression"),
          carte: lire("#parcours-attente"),
          refus: lire("#parcours-refus"),
          refusCoupe:
            elRefus.scrollHeight > elRefus.clientHeight + 1 ||
            elRefus.scrollWidth > elRefus.clientWidth + 1 ||
            styleRefus.overflowY === "hidden" ||
            styleRefus.textOverflow === "ellipsis",
        };
      });

      expect(boites.refusCoupe, `le texte du refus ne doit pas être coupé à ${etiquette}`).toBe(
        false,
      );
      if (avecBandeau) {
        expect(
          chevauchentBoites(boites.bandeau, boites.titre),
          `bandeau/titre à ${etiquette}`,
        ).toBe(false);
        expect(
          chevauchentBoites(boites.bandeau, boites.refus),
          `bandeau/refus à ${etiquette}`,
        ).toBe(false);
      }
      expect(chevauchentBoites(boites.titre, boites.barre), `titre/barre à ${etiquette}`).toBe(
        false,
      );
      expect(chevauchentBoites(boites.barre, boites.carte), `barre/carte à ${etiquette}`).toBe(
        false,
      );
      expect(
        chevauchentBoites(boites.barre, boites.refus),
        `la barre de progression et le refus se recouvrent à ${etiquette} (barre: ${JSON.stringify(boites.barre)}, refus: ${JSON.stringify(boites.refus)})`,
      ).toBe(false);
      expect(
        chevauchentBoites(boites.carte, boites.refus),
        `la carte d'attente et le refus se recouvrent à ${etiquette} (carte: ${JSON.stringify(boites.carte)}, refus: ${JSON.stringify(boites.refus)})`,
      ).toBe(false);

      // Progression et refus entier dans la fenêtre sans défiler (B1).
      expect(boites.barre.height, `la barre reste visible à ${etiquette}`).toBeGreaterThanOrEqual(
        4,
      );
      expect(
        boites.barre.top,
        `haut de la barre dans la fenêtre à ${etiquette}`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        boites.barre.bottom,
        `bas de la barre dans la fenêtre à ${etiquette}`,
      ).toBeLessThanOrEqual(boites.innerHeight + 0.5);
      expect(
        boites.refus.top,
        `haut du refus dans la fenêtre à ${etiquette}`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        boites.refus.bottom,
        `le refus entier tient dans la fenêtre sans défiler à ${etiquette} (refus.bottom=${boites.refus.bottom}, innerHeight=${boites.innerHeight})`,
      ).toBeLessThanOrEqual(boites.innerHeight + 0.5);
    }
  };

  await verifierFenetres("avec-bandeau", true);

  // Sans bandeau de récupération : même exigence.
  await page.evaluate(() => {
    const bandeau = document.getElementById("rappel-de-recuperation");
    if (bandeau) bandeau.hidden = true;
  });
  await verifierFenetres("sans-bandeau", false);
});

test("#496 (2) : menu « Coffre » ouvert pendant le démarrage, la barre de progression reste visible dans le panneau sans le traverser", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await demarrerAvecBandeauEtBouton(page);

  await page.locator("#menu-du-coffre > summary").click();
  await expect(page.locator("#menu-du-coffre")).toHaveAttribute("open", "");

  for (const fenetre of FENETRES_DEMARRAGE_ET_ZOOM) {
    await page.setViewportSize(fenetre);
    await page.evaluate(() => {
      document.querySelector("main").scrollTop = 0;
    });
    const etiquette = `${fenetre.width}x${fenetre.height}`;
    await verifier(page, testInfo, `demarrage-menu-ouvert-${etiquette}`);

    const lireBoites = () =>
      page.evaluate(() => {
        const lire = (sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return {
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
          };
        };
        const main = document.querySelector("main");
        return {
          innerHeight: window.innerHeight,
          scrollHeight: main.scrollHeight,
          clientHeight: main.clientHeight,
          panneau: lire("main"),
          barre: lire("#parcours-progression"),
          titrePanneau: lire("#parcours-titre"),
          gestes: lire("#gestes-du-panneau"),
          lienPanneau: lire("#menu-du-coffre > p"),
        };
      });

    const boites = await lireBoites();

    expect(
      boites.barre.left,
      `la barre de progression ne dépasse pas à gauche du panneau à ${etiquette} (barre: ${JSON.stringify(boites.barre)}, panneau: ${JSON.stringify(boites.panneau)})`,
    ).toBeGreaterThanOrEqual(boites.panneau.left - 0.5);
    expect(
      boites.barre.right,
      `la barre de progression ne dépasse pas à droite du panneau à ${etiquette} (barre: ${JSON.stringify(boites.barre)}, panneau: ${JSON.stringify(boites.panneau)})`,
    ).toBeLessThanOrEqual(boites.panneau.right + 0.5);
    expect(
      boites.barre.top,
      `la barre est dans le panneau à l'ouverture à ${etiquette} (barre.top=${boites.barre.top}, panneau.top=${boites.panneau.top})`,
    ).toBeGreaterThanOrEqual(boites.panneau.top - 0.5);
    expect(
      boites.barre.bottom,
      `la barre est visible dans la fenêtre à l'ouverture du menu à ${etiquette} (barre.bottom=${boites.barre.bottom}, innerHeight=${boites.innerHeight})`,
    ).toBeLessThanOrEqual(boites.innerHeight + 0.5);
    expect(
      chevauchentBoites(boites.barre, boites.titrePanneau),
      `la barre ne recouvre pas le titre du panneau à ${etiquette}`,
    ).toBe(false);
    expect(
      chevauchentBoites(boites.barre, boites.gestes),
      `la barre ne recouvre pas les gestes du panneau à ${etiquette}`,
    ).toBe(false);
    expect(
      chevauchentBoites(boites.barre, boites.lienPanneau),
      `la barre ne recouvre pas le lien du panneau à ${etiquette}`,
    ).toBe(false);

    // En faisant défiler le panneau jusqu'en bas, la barre ne sort pas de la fenêtre (B2).
    if (boites.scrollHeight > boites.clientHeight + 1) {
      await page.evaluate(() => {
        const main = document.querySelector("main");
        main.scrollTop = main.scrollHeight;
      });
      const apresDefilement = await lireBoites();
      expect(
        apresDefilement.barre.top,
        `après défilement du panneau, la barre ne sort pas par le haut à ${etiquette} (barre.top=${apresDefilement.barre.top}, panneau.top=${apresDefilement.panneau.top})`,
      ).toBeGreaterThanOrEqual(apresDefilement.panneau.top - 0.5);
      expect(
        apresDefilement.barre.bottom,
        `après défilement du panneau, la barre reste dans la fenêtre à ${etiquette} (barre.bottom=${apresDefilement.barre.bottom}, innerHeight=${apresDefilement.innerHeight})`,
      ).toBeLessThanOrEqual(apresDefilement.innerHeight + 0.5);
    }
  }
});

test("#496 (3) : couleurs forcées avec mouvement réduit, la barre de progression reste perceptible", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await demarrerAvecBandeauEtBouton(page);

  // Décode un PNG 8 bits RGB/RGBA (tel que produit par Chromium) en pixels [r, g, b] par ligne.
  const lireLignesPng = (tampon) => {
    let pos = 8;
    let largeur = 0;
    let hauteur = 0;
    let typeCouleur = 6;
    const blocsIdat = [];
    while (pos < tampon.length) {
      const longueur = tampon.readUInt32BE(pos);
      const type = tampon.toString("ascii", pos + 4, pos + 8);
      const donnees = tampon.subarray(pos + 8, pos + 8 + longueur);
      if (type === "IHDR") {
        largeur = donnees.readUInt32BE(0);
        hauteur = donnees.readUInt32BE(4);
        typeCouleur = donnees[9];
      } else if (type === "IDAT") {
        blocsIdat.push(donnees);
      }
      pos += 12 + longueur;
    }
    const bpp = typeCouleur === 6 ? 4 : 3;
    const brut = inflateSync(Buffer.concat(blocsIdat));
    const pas = largeur * bpp;
    const pixels = new Uint8Array(hauteur * pas);
    const paeth = (a, b, c) => {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    for (let y = 0; y < hauteur; y += 1) {
      const filtre = brut[y * (pas + 1)];
      const src = y * (pas + 1) + 1;
      const dst = y * pas;
      for (let i = 0; i < pas; i += 1) {
        const x = brut[src + i];
        const a = i >= bpp ? pixels[dst + i - bpp] : 0;
        const b = y > 0 ? pixels[dst - pas + i] : 0;
        const c = y > 0 && i >= bpp ? pixels[dst - pas + i - bpp] : 0;
        let v = x;
        if (filtre === 1) v = (x + a) & 0xff;
        else if (filtre === 2) v = (x + b) & 0xff;
        else if (filtre === 3) v = (x + ((a + b) >> 1)) & 0xff;
        else if (filtre === 4) v = (x + paeth(a, b, c)) & 0xff;
        pixels[dst + i] = v;
      }
    }
    return { largeur, hauteur, bpp, pixels };
  };

  for (const fenetre of FENETRES_DEMARRAGE) {
    await page.setViewportSize(fenetre);
    const etiquette = `${fenetre.width}x${fenetre.height}`;
    await verifier(page, testInfo, `demarrage-forced-colors-${etiquette}`);

    const rect = await page.locator("#parcours-progression").boundingBox();
    expect(rect.width, `largeur visible à ${etiquette}`).toBeGreaterThanOrEqual(100);
    expect(rect.height, `hauteur visible à ${etiquette}`).toBeGreaterThanOrEqual(4);

    // Capture la barre avec une marge de 4 px au-dessus pour lire les pixels réels peints en couleurs forcées.
    const marge = 4;
    const png = await page.screenshot({
      clip: {
        x: Math.floor(rect.x),
        y: Math.max(0, Math.floor(rect.y) - marge),
        width: Math.floor(rect.width),
        height: Math.ceil(rect.height) + marge * 2,
      },
    });
    const { largeur, hauteur, bpp, pixels } = lireLignesPng(png);
    const couleurA = (x, y) => {
      const i = (y * largeur + x) * bpp;
      return `rgb(${pixels[i]}, ${pixels[i + 1]}, ${pixels[i + 2]})`;
    };
    const fond = couleurA(0, 0);
    let pixelsContrastes = 0;
    for (let y = marge; y < hauteur - marge; y += 1) {
      for (let x = 0; x < largeur; x += 1) {
        if (contraste(couleurA(x, y), fond) >= 3) pixelsContrastes += 1;
      }
    }
    const pixelsBarre = largeur * (hauteur - marge * 2);
    expect(
      pixelsContrastes / pixelsBarre,
      `la barre de progression doit être peinte et contrastée en couleurs forcées à ${etiquette} (${pixelsContrastes}/${pixelsBarre} pixels contrastés par rapport à ${fond})`,
    ).toBeGreaterThanOrEqual(0.5);
  }
});
