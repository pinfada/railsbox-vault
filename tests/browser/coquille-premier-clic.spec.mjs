// LE PREMIER CLIC après l'application (#251) : « Verrouiller mon coffre » ne se perd jamais en silence.
//
// Recette QA de la PR #249 (contre-recette n° 8) : juste après que l'application s'est affichée dans
// son cadre — ou y a eu la main —, le premier clic sur un bouton de la coquille restait sans effet ni
// signe ; le second était pris. Aucune machine virtuelle ne tourne ici : l'état « application affichée »
// est publié sur la ligne du cycle comme le geste de démarrage le publierait, et le cadre applicatif est
// le vrai document d'une autre origine.

import { demanderLeCode } from "../support/progression-du-parcours.mjs";
import { expect, test } from "../support/test.mjs";

import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const DELAI = 90_000;
const PHRASE = "marqueur-de-phrase-du-parcours-251-une-phrase-assez-longue";
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });

/** Crée le coffre, éprouve la feuille, termine la visite : mène à l'accueil, coffre ouvert. */
async function jusquALAccueil(page, browserName) {
  await page.goto(new URL("/index.html", SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await expect(ecran(page, "Créer votre coffre")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await demanderLeCode(page, DELAI);
  await bouton(page, "Afficher mon code de récupération").click({ timeout: DELAI });
  const code = ((await page.getByText(FORME_DU_CODE).textContent()) ?? "").trim();
  await bouton(page, "J'ai recopié mon code").click();
  let recharge = page.waitForEvent("load");
  await bouton(page, "Verrouiller mon coffre").click();
  await recharge;
  await page.getByLabel("Code de récupération", { exact: true }).fill(code, { timeout: DELAI });
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  // La visite est finie : la progression le dit, et l'accueil suit la réouverture.
  await page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const fichier = await racine.getFileHandle("parcours.json");
    const progression = JSON.parse(await (await fichier.getFile()).text());
    const flux = await fichier.createWritable();
    await flux.write(JSON.stringify({ ...progression, etapeAtteinte: 9, visiteTerminee: true }));
    await flux.close();
  });
  recharge = page.waitForEvent("load");
  // Le démarrage est joué sur la ligne du cycle : le cadre est donc demandé dès le chargement (ADR 0068).
  const accueil = "/index.html?document-applicatif=/document-applicatif.html";
  await page.goto(new URL(accueil, SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await recharge;
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE, { timeout: DELAI });
  await bouton(page, "Ouvrir mon coffre").click();
  // Firefox ne montre pas l'application (sa limite, ADR 0040) : son accueil n'a pas de titre d'accueil.
  if (browserName === "firefox") {
    await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
    return;
  }
  await expect(ecran(page, "Votre application")).toBeVisible({ timeout: DELAI });
}

/**
 * L'application « s'affiche » : les DEUX lignes du cycle, dans l'ordre où le démarrage les publie.
 * Le démarrage EN COURS n'est pas un détail : c'est lui qui installe le mode travail, pendant que
 * tous les gestes longs sont fermés (#251).
 */
async function afficherLApplication(page, browserName) {
  await page.evaluate(() => {
    document.getElementById("cycle-etat").textContent = "cycle:demarrage-en-cours";
  });
  if (browserName !== "firefox") {
    await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  }
  await page.evaluate(() => {
    document.getElementById("cycle-etat").textContent = "cycle:application-demarree";
  });
  if (browserName === "firefox") return;
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
}

for (const variante of ["après un geste DANS le cadre", "juste après l'affichage"]) {
  test(`#251 : UN clic sur « Verrouiller mon coffre » ${variante} verrouille`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "webkit", "rien ne s'y ouvre : pas d'OPFS synchrone");
    test.skip(
      browserName === "firefox",
      "l'application ne s'y affiche pas (ADR 0040) : aucun premier clic après elle",
    );
    test.setTimeout(240_000);
    await jusquALAccueil(page, browserName);
    await afficherLApplication(page, browserName);
    if (variante.startsWith("après")) {
      await page.frameLocator("#document-applicatif").locator("body").click();
    }
    await page.locator("#menu-du-coffre > summary").click();
    const recharge = page.waitForEvent("load", { timeout: 20_000 });
    await bouton(page, "Verrouiller mon coffre").click();
    await recharge;
    await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
  });
}

test("#251 : un bouton fermé puis rouvert PENDANT qu'il est pressé ne perd pas le clic", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "rien ne s'y ouvre : pas d'OPFS synchrone");
  test.skip(browserName === "firefox", "l'application ne s'y affiche pas (ADR 0040)");
  test.setTimeout(240_000);
  await jusquALAccueil(page, browserName);
  await afficherLApplication(page, browserName);
  await page.locator("#menu-du-coffre > summary").click();
  const cible = bouton(page, "Verrouiller mon coffre");
  // `afficherLApplication` passe par `demarrage-en-cours` (qui ferme les gestes longs) puis
  // `application-demarree` (qui les rouvre deux images plus tard, #251). `mouse.down()` ne
  // vérifie pas l'état activé comme `.click()` : on attend que le bouton soit rouvert avant
  // d'appuyer dessus.
  await expect(cible).toBeEnabled();
  const boite = await cible.boundingBox();
  await page.mouse.move(boite.x + boite.width / 2, boite.y + boite.height / 2);
  // Un rendu au repos programme une mise à jour deux images plus tard.
  // La faire tomber pendant la pression, quelle que soit la vitesse du runner.
  const origine = Date.now();
  await page.clock.install({ time: origine });
  await page.clock.pauseAt(origine + 10_000);
  await page.evaluate(() => {
    document.getElementById("portabilite-etat").textContent = "portabilite:au-repos";
  });
  await page.mouse.down();
  // Pendant la pression, un relevé publié fait RENDRE la page : un geste long s'annonce puis finit.
  await page.evaluate(() => {
    const ligne = document.getElementById("portabilite-etat");
    ligne.textContent = "portabilite:sauvegarde-en-cours";
  });
  await page.clock.runFor(48);
  expect(await cible.isEnabled(), "le bouton reste actif pendant la pression").toBe(true);
  await page.evaluate(() => {
    document.getElementById("portabilite-etat").textContent = "portabilite:au-repos";
  });
  await page.clock.resume();
  const recharge = page.waitForEvent("load", { timeout: 20_000 });
  await page.mouse.up();
  await recharge;
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
});

test("#251 : « Verrouiller mon coffre » REÇU se voit en moins d'une seconde — bouton occupé, ligne d'état", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "rien ne s'y ouvre : pas d'OPFS synchrone");
  test.skip(browserName === "firefox", "l'application ne s'y affiche pas (ADR 0040)");
  test.setTimeout(240_000);
  await jusquALAccueil(page, browserName);
  await afficherLApplication(page, browserName);
  await page.locator("#menu-du-coffre > summary").click();
  // Le relevé de l'épreuve : l'instant du clic, puis celui où le bouton se dit occupé ET où la ligne
  // d'état, lue par les lecteurs d'écran, dit le verrouillage. Gardé dans `sessionStorage`, car le
  // verrouillage RECHARGE la page.
  await page.evaluate(() => {
    const bouton = document.getElementById("verrouiller-le-coffre");
    const attente = document.getElementById("parcours-attente");
    bouton.addEventListener("click", () => sessionStorage.setItem("clic", performance.now()), {
      capture: true,
    });
    new MutationObserver(() => {
      if (sessionStorage.getItem("signe") !== null || sessionStorage.getItem("clic") === null) {
        return;
      }
      if (bouton.getAttribute("aria-busy") !== "true" || attente.textContent === "") return;
      const ecart = performance.now() - Number(sessionStorage.getItem("clic"));
      sessionStorage.setItem(
        "signe",
        JSON.stringify({ ecart, texte: attente.textContent, ferme: bouton.disabled }),
      );
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
  });
  const recharge = page.waitForEvent("load", { timeout: 20_000 });
  await bouton(page, "Verrouiller mon coffre").click();
  await recharge;
  const signe = JSON.parse(await page.evaluate(() => sessionStorage.getItem("signe")));
  expect(signe, "le geste reçu a donné un signe avant le rechargement").not.toBeNull();
  expect(signe.ecart).toBeLessThan(1_000);
  expect(signe.texte).toMatch(/[Vv]errouillage/);
  expect(signe.ferme).toBe(true);
});

test("#251, Chromium et WebKit : un geste long pressé pendant un rendu de la page n'est pas perdu", async ({
  page,
  browserName,
}) => {
  // Firefox : la souris de Playwright n'y livre AUCUN événement de pointeur à ce scénario — ni
  // pointerdown, ni click, sonde du 19/09/2026 —, avec ou sans la garde. La mesure n'y dirait rien.
  test.skip(browserName === "firefox", "appui souris non livré par le pilote sous Firefox");
  // WebKit éphémère (#231) : `getDirectory()` y rejette `UnknownError` (mesuré), l'écran de création
  // n'existe pas. Le geste long pressé pendant un rendu n'y est donc PAS mesuré — limite écrite, non un
  // succès : un contexte WebKit persistant le permettrait, ce dépôt ne le mesure pas (docs/testing.md).
  test.skip(
    browserName === "webkit",
    "WebKit éphémère : pas d'écran de création, geste long non mesuré",
  );
  test.setTimeout(120_000);
  await page.goto(new URL("/index.html", SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await expect(ecran(page, "Créer votre coffre")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  const cible = bouton(page, "Créer mon coffre");
  const boite = await cible.boundingBox();
  await page.mouse.move(boite.x + boite.width / 2, boite.y + boite.height / 2);
  await page.mouse.down();
  // Pendant la pression, un relevé publié fait RENDRE la page : un geste long s'annonce puis finit.
  await page.evaluate(() => {
    document.getElementById("portabilite-etat").textContent = "portabilite:sauvegarde-en-cours";
  });
  await page.evaluate(() => {
    document.getElementById("portabilite-etat").textContent = "portabilite:au-repos";
  });
  await page.mouse.up();
  if (browserName === "webkit") {
    // Aucun coffre ne s'y crée (pas d'OPFS synchrone) : le clic PRIS se voit à son refus, dit.
    await expect(page.getByRole("alert")).toContainText("navigateur", { timeout: DELAI });
    return;
  }
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
});

// LE CAS QUE LA MESURE A RÉVÉLÉ (#251, banc du 20/09/2026) : à l'instant où l'application s'affiche,
// AUCUN geste de la coquille ne bouge.
//
// `tools/reproduire-le-premier-clic.mjs`, sous Chrome installé fenêtré et machine virtuelle RÉELLE, a
// relevé un décalage de mise en page de 0,187 au moment de l'affichage : `#cycle` — la section qui
// porte « Verrouiller mon coffre » — remontait de 262 pixels, et `#portabilite`, qui porte
// « Sauvegarder mon coffre », se déplaçait aussi. Une main déjà visée clique alors à côté : aucun
// effet, aucun signe, second clic pris — exactement le symptôme de l'issue, et il touche une personne
// autant qu'un pilote.
//
// Le repli du mode travail se fait désormais au DÉBUT du démarrage, pendant que tous les gestes longs
// sont fermés. Ce que cette épreuve tient : entre « application affichée » et dix secondes plus tard,
// la zone des gestes ne bouge pas d'un pixel, et aucun décalage subi ne la nomme.
test("#251 : entre l'affichage de l'application et dix secondes plus tard, aucun geste de la coquille ne bouge", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "rien ne s'y ouvre : pas d'OPFS synchrone");
  test.skip(browserName === "firefox", "l'application ne s'y affiche pas (ADR 0040)");
  test.setTimeout(240_000);
  await jusquALAccueil(page, browserName);

  const rectangle = (id) =>
    page.evaluate((cible) => {
      const noeud = document.getElementById(cible);
      if (noeud === null) return null;
      const boite = noeud.getBoundingClientRect();
      return { x: boite.x, y: boite.y, l: boite.width, h: boite.height };
    }, id);
  // La zone des GESTES : les deux sections que la mesure a vues bouger, et leurs boutons.
  const GESTES = ["cycle", "portabilite", "verrouiller-le-coffre", "sauvegarder-le-coffre"];
  const releve = async () =>
    Object.fromEntries(await Promise.all(GESTES.map(async (id) => [id, await rectangle(id)])));

  // Le démarrage COMMENCE : c'est là que le mode travail s'installe, gestes longs fermés.
  await page.evaluate(() => {
    document.getElementById("cycle-etat").textContent = "cycle:demarrage-en-cours";
  });
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await expect(page.locator("#verrouiller-le-coffre")).toBeDisabled();
  // Le démarrage n'est plus un geste OFFERT pendant qu'il court : le bouton est fermé ET retiré de
  // l'affichage, donc hors de portée du pointeur comme de la tabulation, et il sort de l'arbre
  // d'accessibilité — un rôle ne le trouve plus. C'est ce que « parcours-utilisateur » mesure de bout
  // en bout ; ici, sans machine virtuelle.
  await expect(page.locator("#demarrer-application")).toBeHidden();
  await expect(page.locator("#demarrer-application")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Démarrer l'application", exact: true }),
  ).toHaveCount(0);
  // L'application S'AFFICHE, et dix secondes passent — la fenêtre où la QA a perdu ses clics.
  await page.evaluate(() => {
    document.getElementById("cycle-etat").textContent = "cycle:application-demarree";
  });
  await expect(page.locator("#verrouiller-le-coffre")).toBeEnabled();
  // Les décalages qui comptent sont ceux d'APRÈS la réouverture : avant, rien ne se clique.
  await page.evaluate(() => {
    globalThis.__decalagesApresOuverture = [];
    new PerformanceObserver((liste) => {
      for (const entree of liste.getEntries()) {
        globalThis.__decalagesApresOuverture.push({
          valeur: entree.value,
          geste: entree.hadRecentInput,
          sources: [...(entree.sources ?? [])].map((source) => ({
            noeud: source.node?.id || source.node?.tagName || null,
            de: source.previousRect?.y ?? null,
            a: source.currentRect?.y ?? null,
          })),
        });
      }
    }).observe({ type: "layout-shift" });
  });

  // CE QUI EST TENU : les gestes ne sont ROUVERTS qu'une fois la mise en page posée, et à partir de
  // là plus rien ne les déplace. Ce qui bouge encore bouge pendant qu'ils sont FERMÉS — et un bouton
  // fermé se voit fermé, il ne se clique pas dans le vide.
  const aLOuverture = await releve();
  await page.waitForTimeout(10_000);
  const apres = await releve();
  for (const id of GESTES) {
    expect(
      apres[id],
      `« ${id} » a bougé APRÈS la réouverture des gestes, ou dans les dix secondes`,
    ).toEqual(aLOuverture[id]);
  }
  // Et aucun décalage SUBI n'a nommé la zone des gestes après leur réouverture.
  const subis = await page.evaluate((zone) => {
    const dedans = (entree) => entree.sources.some((source) => zone.includes(source.noeud));
    return globalThis.__decalagesApresOuverture
      .filter((entree) => entree.geste !== true)
      .filter(dedans);
  }, GESTES);
  expect(subis, `la zone des gestes a subi un décalage : ${JSON.stringify(subis)}`).toEqual([]);

  // Et le geste part au PREMIER clic, visé là où le bouton se trouve alors (dans le panneau, #370).
  await page.locator("#menu-du-coffre > summary").click();
  const cible = bouton(page, "Verrouiller mon coffre");
  await cible.scrollIntoViewIfNeeded();
  const boite = await cible.boundingBox();
  const recharge = page.waitForEvent("load", { timeout: 20_000 });
  await page.mouse.move(boite.x + boite.width / 2, boite.y + boite.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await recharge;
  await expect(ecran(page, "Rouvrir votre coffre")).toBeVisible({ timeout: DELAI });
});

test("#251 : ouvrir le menu avec le rappel visible ne décale pas « Verrouiller mon coffre »", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "rien ne s'y ouvre : pas d'OPFS synchrone");
  test.skip(browserName === "firefox", "l'application ne s'y affiche pas (ADR 0040)");
  test.setTimeout(120_000);
  await page.goto(new URL("/index.html", SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await expect(ecran(page, "Créer votre coffre")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(ecran(page, "Travailler dans l'application")).toBeVisible({ timeout: DELAI });
  await afficherLApplication(page, browserName);
  const rappel = page.locator("#rappel-de-recuperation");
  await expect(rappel).toBeVisible();
  const cible = bouton(page, "Verrouiller mon coffre");
  const { avant, apres } = await page.evaluate(async () => {
    const menu = document.getElementById("menu-du-coffre");
    const ver = document.getElementById("verrouiller-le-coffre");
    const toggle = new Promise((r) => menu.addEventListener("toggle", r, { once: true }));
    menu.querySelector("summary").click();
    const avant = ver.getBoundingClientRect().y;
    await toggle;
    await new Promise((r) => requestAnimationFrame(r));
    const apres = ver.getBoundingClientRect().y;
    return { avant, apres };
  });
  expect(apres, "le toggle asynchrone du menu ne doit pas décaler le bouton").toBe(avant);
  await expect(cible).toBeVisible();
  await expect(rappel).toBeVisible();
  expect(await rappel.evaluate((el) => el.parentElement?.id)).toBe("parcours");
});
