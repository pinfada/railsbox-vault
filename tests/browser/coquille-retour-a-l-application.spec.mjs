// APRÈS UN GESTE DU COFFRE, LA PERSONNE RETROUVE SON APPLICATION (#610), par les clics d'une personne.
//
// Sauvegarder, verrouiller puis rouvrir, restaurer : chaque geste réussi ramène à l'application, qui
// redémarre sans clic de plus. Un geste refusé dit pourquoi, et un redémarrage impossible laisse un
// écran avec une issue — jamais une boucle.
//
// Aucune machine virtuelle : la coquille INSTALLE un petit disque, et le boot échoue faute de noyau, ou
// reste en cours quand l'épreuve retient le noyau. Que Rails s'affiche vraiment après chaque geste est
// prouvé par `tests/e2e/parcours-utilisateur.spec.mjs`, sur l'image de référence.

import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { descripteur, servirLApplication } from "../support/application-installable.mjs";
import { expect, test } from "../support/test.mjs";

const PHRASE = "une phrase de retour assez longue pour la calibration";
const DELAI = 30_000;
const TRAVAILLER = "Travailler dans l'application";
const SAUVEGARDER = "Sauvegarder votre coffre";

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const champDuCode = (page) => page.getByLabel("Code de récupération", { exact: true });

/** Compte les démarrages que CE document a commencés : un rechargement repart de zéro. */
const demarrages = (page) => page.evaluate(() => globalThis.__demarrages);

async function nouvellePage(contexte) {
  const page = await contexte.newPage();
  await page.addInitScript(() => {
    globalThis.__demarrages = 0;
    globalThis.__regionRendue = [];
    document.addEventListener("DOMContentLoaded", () => {
      // À chaque image : la région de l'annonce est-elle rendue, et que dit-elle ?
      const region = document.querySelector("#annonce-du-geste-texte");
      const relever = () => {
        if (region?.checkVisibility()) globalThis.__regionRendue.push(region.textContent);
        requestAnimationFrame(relever);
      };
      relever();
      const ligne = document.querySelector("#cycle-etat");
      if (ligne === null) return;
      new MutationObserver(() => {
        if (ligne.textContent === "cycle:demarrage-en-cours") globalThis.__demarrages += 1;
      }).observe(ligne, { childList: true, characterData: true, subtree: true });
    });
  });
  return page;
}

async function ouvrirLaCoquille(page, requete = "") {
  await page.goto(new URL(`/index.html${requete}`, SHELL_ORIGIN).toString(), {
    waitUntil: "commit",
  });
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
}

async function ouvrirParLaPhrase(page, libelle = "Ouvrir mon coffre") {
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE, { timeout: DELAI });
  await bouton(page, libelle).click();
}

async function ouvrirParLeCode(page, code) {
  await champDuCode(page).fill(code, { timeout: DELAI });
  await bouton(page, "Ouvrir mon coffre avec le code").click();
}

async function verrouiller(page) {
  await expect(page.locator("#parcours-progression-etat")).toHaveText("progression:ecrite");
  const recharge = page.waitForEvent("load");
  await bouton(page, "Verrouiller mon coffre").click();
  await recharge;
}

async function creerUnCoffre(page) {
  await ouvrirLaCoquille(page);
  await bouton(page, "Commencer").click();
  await ouvrirParLaPhrase(page, "Créer mon coffre");
  await expect(ecran(page, TRAVAILLER)).toBeVisible({ timeout: DELAI });
}

const bootRefuse = (page) =>
  expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, { timeout: DELAI });

/** Un coffre neuf et son application INSTALLÉE, puis l'écran de l'étape 5. */
async function coffreInstalle(page) {
  await creerUnCoffre(page);
  await bouton(page, "Démarrer l'application").click();
  await bootRefuse(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
}

/** L'application a redémarré UNE fois, et l'écran est le sien. */
async function exigerLeRedemarrage(page) {
  await expect.poll(() => demarrages(page), { timeout: DELAI }).toBe(1);
  await expect(ecran(page, TRAVAILLER)).toBeVisible();
}

/** Le boot a échoué : la cause est dite, un geste est offert, et rien ne repart tout seul. */
async function exigerUneIssueSansBoucle(page) {
  await bootRefuse(page);
  await expect(page.locator("#parcours-refus")).not.toBeEmpty();
  // Jamais démarrée, l'application propose de « reprendre » son installation ; sinon, de démarrer.
  await expect(
    page.getByRole("button", { name: /^(Démarrer l'application|Reprendre l'installation)$/ }),
  ).toBeEnabled();
  await page.waitForTimeout(2_000);
  expect(await demarrages(page), "aucune boucle").toBe(1);
}

/** Jusqu'à l'écran « Sauvegarder votre coffre », code vérifié, rien encore de sauvegardé. */
async function pretASauvegarder(page) {
  await coffreInstalle(page);
  await verrouiller(page);
  await ouvrirParLaPhrase(page);
  if (!(await ecranDeLaSauvegarde(page))) {
    await bootRefuse(page);
    await bouton(page, "Continuer : Sauvegarder votre coffre").click();
  }
  await bouton(page, "Sauvegarder mon coffre").click();
  await bouton(page, "Afficher mon code de récupération").click({ timeout: DELAI });
  await expect(page.locator("#feuille-code")).not.toBeEmpty({ timeout: DELAI });
  const code = (await page.locator("#feuille-code").textContent()).trim();
  await bouton(page, "J'ai recopié mon code").click();
  await verrouiller(page);
  await ouvrirParLeCode(page, code);
  await expect(ecran(page, SAUVEGARDER)).toBeVisible({ timeout: DELAI });
  return code;
}

/** L'écran où une réouverture de l'étape 5 menait avant #610 : la sauvegarde. */
async function ecranDeLaSauvegarde(page) {
  const arrivee = ecran(page, SAUVEGARDER).or(ecran(page, TRAVAILLER));
  await expect(arrivee).toBeVisible({ timeout: DELAI });
  return (await arrivee.textContent()) === SAUVEGARDER;
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "l'application ne démarre que sous Chromium (ADR 0038)");
  test.setTimeout(150_000);
});

test("verrouiller puis rouvrir : l'application redémarre sans clic ; un boot impossible dit pourquoi, sans boucle", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  await coffreInstalle(page);
  await verrouiller(page);
  await ouvrirParLaPhrase(page);
  await exigerLeRedemarrage(page);
  await exigerUneIssueSansBoucle(page);
  // La visite n'est pas perdue : « Continuer » mène à l'étape suivante.
  await expect(bouton(page, "Continuer : Sauvegarder votre coffre")).toBeVisible();
});

test("sauvegarder : un clic, un fichier, puis l'application redémarre et la sauvegarde reste annoncée", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  await pretASauvegarder(page);
  expect(await demarrages(page), "la sauvegarde attend son clic").toBe(0);

  await retenirLeDemarrage(context);
  const telechargement = page.waitForEvent("download", { timeout: DELAI });
  await bouton(page, "Sauvegarder mon coffre").click();
  await telechargement;
  await exigerLeRedemarrage(page);
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await expect(page.locator('[data-bloc="espace-de-travail"]')).toBeVisible();
  await expect(page.locator("#annonce-du-geste")).toContainText("Votre sauvegarde est faite");
  await expect(page.locator("#annonce-du-geste")).toBeVisible();
  // Un lecteur d'écran ne lit que ce qui arrive dans une région déjà rendue, et vide.
  expect(await page.evaluate(() => globalThis.__regionRendue[0])).toBe("");
  // Le lien qui remet le fichier est dans le menu « Coffre », que l'annonce nomme.
  await page.locator("#menu-du-coffre > summary").click();
  await expect(page.getByRole("link", { name: "Enregistrer la sauvegarde" })).toBeVisible();
  await expect(page.locator("#parcours-reussite")).toContainText("Votre application redémarre.");
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:demarrage-en-cours");
});

/**
 * Aucun artefact n'arrive plus : le démarrage reste EN COURS. Le premier demandé est v86 lui-même, avant
 * le noyau : retenir le noyau seul laissait le boot échouer aussitôt là où v86 n'est pas installé.
 */
async function retenirLeDemarrage(contexte) {
  await contexte.route("**/vendor/v86/**", () => {});
  await contexte.route("**/artifacts/sauvegarde-test/**", () => {});
}

/** L'application s'affiche : l'état du cycle est simulé, le banc n'a pas de machine virtuelle. */
const simulerLApplicationAffichee = (page) =>
  page.evaluate(() => {
    document.querySelector("#cycle-etat").textContent = "cycle:application-demarree";
  });

for (const largeur of [640, 1280]) {
  test(`après une sauvegarde, à ${largeur} px : l'application est visible, rien ne la recouvre, et la sauvegarde reste dite`, async ({
    context,
  }, testInfo) => {
    await servirLApplication(context);
    const page = await nouvellePage(context);
    await page.setViewportSize({ width: largeur, height: 800 });
    await pretASauvegarder(page);
    await retenirLeDemarrage(context);
    await bouton(page, "Sauvegarder mon coffre").click();
    await exigerLeRedemarrage(page);
    await simulerLApplicationAffichee(page);
    await expect(page.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
    const cadre = page.locator("#cadre-applicatif");
    await expect(cadre).toBeVisible();
    const annonce = page.locator("#annonce-du-geste");
    await expect(annonce).toBeVisible();
    await expect(annonce).toContainText("Votre sauvegarde est faite");
    await page.screenshot({ path: testInfo.outputPath(`annonce-${largeur}.png`) });
    const mesure = await cadre.evaluate((noeud) => {
      const { left, top, width, height } = noeud.getBoundingClientRect();
      const points = [0.02, 0.5, 0.98].flatMap((x) => [0.02, 0.5, 0.98].map((y) => [x, y]));
      const recouverts = points.filter(
        ([x, y]) => !noeud.contains(document.elementFromPoint(left + x * width, top + y * height)),
      );
      return { width, height, recouverts };
    });
    expect(mesure.recouverts, "points du cadre recouverts").toEqual([]);
    expect(mesure.width).toBe(largeur);
    expect(mesure.height).toBeGreaterThan(500);
    await bouton(page, "Fermer l'annonce").click();
    await expect(annonce).toBeHidden();
  });
}

/** L'élément qui a le focus, et s'il se voit : « masqué à l'œil » compte pour invisible. */
const focus = (page) =>
  page.evaluate(() => {
    const actif = document.activeElement;
    const { width, height } = actif.getBoundingClientRect();
    return { nom: actif.textContent.trim().slice(0, 40), visible: width > 1 && height > 1 };
  });

for (const [cas, viser, attendu] of [
  ["posé sur « Aller au parcours », il y reste", "#lien-d-evitement", "Aller à l'application"],
  ["resté dans le panneau qui se ferme, il arrive sur « Coffre »", null, "Coffre"],
]) {
  test(`le focus, après une sauvegarde au clavier : ${cas}`, async ({ context }) => {
    await servirLApplication(context);
    const page = await nouvellePage(context);
    await pretASauvegarder(page);
    await retenirLeDemarrage(context);
    await bouton(page, "Sauvegarder mon coffre").focus();
    await page.keyboard.press("Enter");
    if (viser !== null) await page.locator(viser).focus();
    expect(await demarrages(page), "le focus est posé avant le départ").toBe(0);
    await exigerLeRedemarrage(page);
    await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
    await expect.poll(() => focus(page)).toEqual({ nom: attendu, visible: true });
    await simulerLApplicationAffichee(page);
    await page.waitForTimeout(500);
    expect(await focus(page)).toEqual({ nom: attendu, visible: true });
  });
}

for (const largeur of [640, 1280]) {
  test(`révoquer, application affichée, à ${largeur} px : l'explication se lit sans geste, sans recouvrir les boutons`, async ({
    context,
  }, testInfo) => {
    await servirLApplication(context);
    const page = await nouvellePage(context);
    await page.setViewportSize({ width: largeur, height: 800 });
    const code = await pretASauvegarder(page);
    await bouton(page, "Sauvegarder mon coffre").click();
    await exigerLeRedemarrage(page);
    await bootRefuse(page);
    await bouton(page, "Continuer : Restaurer sur un autre appareil").click();
    await bouton(page, "Continuer : Récupérer votre coffre avec le code").click();
    await verrouiller(page);
    await retenirLeDemarrage(context);
    await ouvrirParLeCode(page, code);
    await exigerLeRedemarrage(page);
    await simulerLApplicationAffichee(page);
    await page.locator("#menu-du-coffre > summary").click();
    await bouton(page, "Continuer : Révoquer en urgence").click();
    const etape = page.getByRole("region", { name: "Révoquer en urgence" });
    const explication = etape.getByText(/sauvegardes déjà faites restent ouvrables/);
    await expect(explication).toBeVisible();
    await expect(explication).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`revoquer-${largeur}.png`) });
    for (const nom of [
      "Terminer sans révoquer",
      "Révoquer tous les autres moyens d'ouvrir ce coffre",
    ]) {
      // Le clic d'essai échoue si quoi que ce soit recouvre le bouton.
      await bouton(page, nom).click({ trial: true });
    }
  });
}

test("vue complète : rien ne redémarre seul après une sauvegarde, et rien ne l'annonce", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  const code = await pretASauvegarder(page);
  await ouvrirLaCoquille(page, "?vue=complete");
  await ouvrirParLeCode(page, code);
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  await simulerLApplicationAffichee(page);
  await page.click("#sauvegarder-le-coffre");
  await expect(page.locator("#portabilite-etat")).toContainText("sauvegarde-prete", {
    timeout: DELAI,
  });
  await expect(page.locator("#parcours-reussite")).toContainText("L'application a été arrêtée");
  await page.waitForTimeout(1_000);
  await expect(page.locator("#parcours-reussite")).not.toContainText("redémarre");
  expect(await demarrages(page)).toBe(0);
});

test("la feuille vérifiée : l'application redémarre, et la personne VOIT que sa feuille est juste", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  await coffreInstalle(page);
  await ouvrirLaCoquille(page, "?vue=complete");
  await ouvrirParLaPhrase(page, /^Ouvrir mon coffre$|^Créer mon coffre$/);
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  await page.click("#creer-recuperation");
  await expect(page.locator("#feuille-code")).not.toBeEmpty({ timeout: DELAI });
  const code = (await page.locator("#feuille-code").textContent()).trim();
  await retenirLeDemarrage(context);
  await ouvrirLaCoquille(page);
  await expect(ecran(page, "Vérifier votre code de récupération")).toBeVisible({ timeout: DELAI });
  await ouvrirParLeCode(page, code);
  await exigerLeRedemarrage(page);
  await expect(page.locator("#annonce-du-geste")).toBeVisible();
  await expect(page.locator("#annonce-du-geste")).toContainText("Votre feuille est juste");
});

test("sauvegarder, puis un boot impossible : la cause et la sauvegarde faite sont dites toutes les deux", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  await pretASauvegarder(page);
  await bouton(page, "Sauvegarder mon coffre").click();
  await exigerLeRedemarrage(page);
  await exigerUneIssueSansBoucle(page);
  await expect(page.locator("#parcours-reussite")).toContainText("Sauvegarde de");
  await expect(bouton(page, "Continuer : Restaurer sur un autre appareil")).toBeVisible();
});

test("restaurer : ouverte par le code, la personne arrive sur son application, pas sur la révocation", async ({
  context,
  browser,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  const code = await pretASauvegarder(page);
  const telechargement = page.waitForEvent("download", { timeout: DELAI });
  await bouton(page, "Sauvegarder mon coffre").click();
  const fichier = await (await telechargement).path();

  const ailleurs = await browser.newContext();
  try {
    await servirLApplication(ailleurs);
    const b = await nouvellePage(ailleurs);
    await ouvrirLaCoquille(b);
    await bouton(b, "J'ai déjà une sauvegarde").click();
    await b.getByLabel("Fichier de sauvegarde", { exact: true }).setInputFiles(fichier);
    await bouton(b, "Restaurer ma sauvegarde sur cet appareil").click();
    await expect(champDuCode(b)).toBeVisible({ timeout: DELAI });
    expect(await demarrages(b), "rien ne démarre coffre fermé").toBe(0);
    await ouvrirParLeCode(b, code);
    await exigerLeRedemarrage(b);
    await expect(ecran(b, "Révoquer en urgence")).toHaveCount(0);
    await exigerUneIssueSansBoucle(b);
  } finally {
    await ailleurs.close();
  }
});

test("un geste refusé dit pourquoi et ne démarre rien", async ({ context }) => {
  const page = await nouvellePage(context);
  await creerUnCoffre(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouiller(page);
  await ouvrirParLaPhrase(page);
  if (!(await ecranDeLaSauvegarde(page))) {
    await bouton(page, "Continuer : Sauvegarder votre coffre").click();
  }
  await bouton(page, "Sauvegarder mon coffre").click();
  await expect(page.locator("#parcours-refus")).toContainText("rien à sauvegarder", {
    timeout: DELAI,
  });
  await page.waitForTimeout(1_500);
  expect(await demarrages(page)).toBe(0);
});

for (const [nom, changer, attendu, gestes] of [
  [
    "une autre application est servie",
    (servie) => (servie.descripteur = descripteur({ id: "une-autre-application" })),
    "une autre application",
    ["Sauvegarder mon coffre", "Verrouiller mon coffre"],
  ],
  [
    "une mise à jour est proposée",
    (servie) => (servie.descripteur = descripteur({ version: "1.1.0", precedent: "1.0.0" })),
    null,
    ["Mettre à jour l'application", "Plus tard"],
  ],
]) {
  test(`redémarrage impossible ou à choisir — ${nom} : rien ne part, et l'écran offre une issue`, async ({
    context,
  }) => {
    const servie = await servirLApplication(context);
    const page = await nouvellePage(context);
    await coffreInstalle(page);
    await verrouiller(page);
    changer(servie);
    await ouvrirParLaPhrase(page);
    await expect(ecran(page, TRAVAILLER)).toBeVisible({ timeout: DELAI });
    for (const geste of gestes) await expect(bouton(page, geste)).toBeVisible({ timeout: DELAI });
    if (attendu !== null) await expect(page.locator("#parcours-refus")).toContainText(attendu);
    await page.waitForTimeout(1_500);
    expect(await demarrages(page)).toBe(0);
  });
}

test("hors connexion sans version gardée : l'écran dit ce qui manque et offre une issue, sans boucle", async ({
  context,
}) => {
  await servirLApplication(context);
  const page = await nouvellePage(context);
  await coffreInstalle(page);
  await verrouiller(page);
  await context.route("**/artifacts/application.json", (route) => route.abort());
  await ouvrirParLaPhrase(page);
  await expect(ecran(page, TRAVAILLER)).toBeVisible({ timeout: DELAI });
  await expect(page.locator("#parcours-refus")).not.toBeEmpty({ timeout: DELAI });
  await expect(
    bouton(page, "Démarrer l'application").or(bouton(page, "Sauvegarder mon coffre")).first(),
  ).toBeVisible();
  await page.waitForTimeout(2_000);
  expect(await demarrages(page), "aucune boucle").toBeLessThanOrEqual(1);
});

test("#635 : le Worker publie le refus d'une reprise locale puis démarre à froid après réouverture", async ({
  context,
}) => {
  await servirLApplication(context);
  await context.route(
    (url) => url.pathname === "/src/vm/boot-de-reference.mjs" && !url.search,
    (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `
import { bootEtVerifier as vraiBoot } from "/src/vm/boot-de-reference.mjs?epreuve-635";
class Ide {}
class V86 {
  constructor({hdb}) { this.v86={cpu:{devices:{ide:{primary:{master:new Ide(),slave:Object.assign(new Ide(),{buffer:hdb})}}}}}; }
  add_listener(_nom, f) { this.emettre = (texte) => { for (const o of new TextEncoder().encode(texte)) f(o); }; }
  run() {}
  stop() {}
  destroy() {}
  async save_state() { return new Uint8Array([42]).buffer; }
  async restore_state() { throw new Error("restauration refusée par la machine d'épreuve"); }
  serial0_send(ligne) { const [,verbe,id] = ligne.trim().split(" "); if (verbe !== "FIN") return; const http = "HTTP/1.1 200 OK\\r\\n\\r\\n{}"; this.emettre("@VLT1 RSB " + id + " " + http.length + "\\n@VLT1 DAT " + id + " " + btoa(http) + "\\n@VLT1 END " + id + "\\n"); }
}
export function bootEtVerifier(options) {
  const vide = new Uint8Array();
  const runtimeBundle = { V86, empreinteImage:new Uint8Array(32).fill(3), reserveComplete:true, artifacts:{wasm:vide,bios:vide,vgaBios:vide,kernel:vide,initrd:vide,disqueSysteme:new Uint8Array(8192),planDisqueSysteme:{octets:8192,paquet:{debut:4096,octets:4096}}} };
  return vraiBoot({...options,runtimeBundle});
}`,
      }),
  );
  const page = await nouvellePage(context);
  await creerUnCoffre(page);
  await bouton(page, "Démarrer l'application").click();
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree", {
    timeout: DELAI,
  });
  await page.locator("#menu-du-coffre > summary").click();
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouiller(page);
  await ouvrirParLaPhrase(page);
  if (process.env.PREUVE_ROUGE_635 === "1") {
    await expect(page.locator("#cycle-etat")).toHaveText(
      "cycle:demarrage-refuse:VAULT_COQUILLE_GESTE_ROMPU",
      { timeout: DELAI },
    );
    await expect(page.locator("#parcours-refus")).toContainText("sans cause identifiée", {
      timeout: DELAI,
    });
    return;
  }
  await expect(page.locator("#cycle-etat")).toHaveText(
    "cycle:demarrage-refuse:VAULT_COQUILLE_INSTANTANE_LOCAL_ECARTE",
    { timeout: DELAI },
  );
  await expect(page.locator("#parcours-refus")).toContainText(
    "Vos données dans le coffre n'ont pas été modifiées. Rechargez la page, puis rouvrez votre coffre. Votre application redémarrera sans reprendre sa session précédente : ce sera plus long cette fois.",
  );
  await page.reload();
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#cycle-etat")).toHaveText("cycle:application-demarree", {
    timeout: DELAI,
  });
  await expect
    .poll(
      async () =>
        (await page.locator("#coquille-rapport").evaluate((n) => JSON.parse(n.textContent)))
          .application?.instantaneUtilise,
      { timeout: DELAI },
    )
    .toBe(false);
});
