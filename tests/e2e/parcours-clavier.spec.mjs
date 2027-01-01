import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";
import { E2E_ORIGIN_COQUILLE, E2E_ORIGIN_COQUILLE_B } from "../../playwright.e2e.config.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";

const phrase = "une phrase publique pour le parcours entier au clavier 194";
const titre = (page, nom) => page.getByRole("heading", { level: 2, name: nom, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const attendre = async (page, nom) => expect(titre(page, nom)).toBeVisible({ timeout: 120_000 });

// Tab traverse les vrais documents imbriqués ; aucun focus forcé ni clic de pointeur. Un cadre qui a
// perdu le focus garde son `activeElement` : la cible n'est admise que si son document A le focus
// (revue de la PR #216, constat 15).
async function tabuler(page, cible, touche = "Tab") {
  for (let i = 0; i < 80; i += 1) {
    const atteinte = await cible.evaluate(
      (node) => node.ownerDocument.hasFocus() && node === node.ownerDocument.activeElement,
    );
    if (atteinte) return;
    await page.keyboard.press(touche);
  }
  throw new Error(`Cible inaccessible au clavier : ${await cible.textContent()}`);
}
async function activer(page, cible, touche) {
  await expect(cible).toBeEnabled({ timeout: 120_000 });
  await tabuler(page, cible, touche);
  await page.keyboard.press("Enter");
}
async function saisir(page, cible, valeur) {
  await tabuler(page, cible);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(valeur);
}
/** L'application redémarre sans geste (#610) ; la visite continue par le menu « Coffre », au clavier. */
async function continuerParLeMenu(page, nom) {
  await expect(page.locator("#cycle-etat")).toContainText("application-demarree", {
    timeout: 420_000,
  });
  const menu = page.locator("#menu-du-coffre");
  if ((await menu.getAttribute("open")) === null) {
    await activer(page, menu.locator("> summary"), "Shift+Tab");
  }
  await activer(page, bouton(page, nom));
}
function prealableAbsent() {
  const chemin = resolve("tools/build-reference-image/manifest.json");
  if (!existsSync(chemin)) return "manifeste de l'image absent";
  const manifeste = JSON.parse(readFileSync(chemin, "utf8"));
  const absents = manifeste.artifacts.filter(
    (a) => !existsSync(resolve("artifacts/reference-image", a.name)),
  );
  if (absents.length) return `image absente : ${absents.map((a) => a.name).join(", ")}`;
  if (!existsSync("artifacts/application.json")) return "descripteur applicatif absent";
  const v86 = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
  return v86.length ? `runtime absent : ${v86.join(", ")}` : null;
}

test("les neuf étapes sont traversées au clavier, y compris Rails et les refus", async ({
  context,
  chronologie,
}, testInfo) => {
  exigerLesPrealables(prealableAbsent(), "parcours-clavier.spec.mjs");
  test.setTimeout(900_000);
  const a = await context.newPage();
  await a.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await a.goto(`${E2E_ORIGIN_COQUILLE}/index.html`);
  await attendre(a, "Créer votre coffre");
  chronologie.etape("1-creation-clavier");
  await activer(a, bouton(a, "Commencer"));
  await attendre(a, "Choisir comment l'ouvrir");
  chronologie.etape("2-phrase-clavier");
  await saisir(a, a.getByLabel("Votre phrase", { exact: true }), phrase);
  await activer(a, bouton(a, "Créer mon coffre"));
  await attendre(a, "Travailler dans l'application");
  await expect(a.locator("#rappel-de-recuperation")).toContainText(
    "votre phrase est le seul moyen d'ouvrir le coffre",
  );
  chronologie.etape("4-boot-clavier");
  await activer(a, bouton(a, "Démarrer l'application"));
  // Le message vit dans le panneau du coffre (ADR 0043) : on attend l'état publié par le cycle.
  await expect(a.locator("#cycle-etat")).toContainText("application-demarree", {
    timeout: 600_000,
  });
  const rails = a
    .getByTitle("document applicatif", { exact: true })
    .contentFrame()
    .getByTitle("application servie par le guest", { exact: true })
    .contentFrame();
  const libelle = rails.getByLabel("Libellé", { exact: true });
  await expect(libelle).toBeVisible({ timeout: 180_000 });
  await expect(bouton(a, "Démarrer l'application")).toBeHidden();
  await expect(titre(a, "Travailler dans l'application")).toBeFocused();
  const aide = a.locator("#parcours-aide");
  await expect(aide).not.toHaveAttribute("open", "");
  const positionCadre = await a.locator("#cadre-applicatif").boundingBox();
  expect(positionCadre.y, "l'application est visible près du haut de la page").toBeLessThan(380);
  // ADR 0043 (Conséquences) : application démarrée, menu « Coffre » fermé, le panneau — l'aide comprise —
  // est hors de l'ordre de tabulation (#302). Au clavier, l'aide s'atteint PAR le menu, qui est dans la
  // barre : même exigence qu'avant (atteindre l'aide et la basculer deux fois sans perdre la session
  // Rails), un geste de plus. `tests/apparence/parcours-restes.spec.mjs` prouve les deux faces.
  const menu = a.locator("#menu-du-coffre > summary");
  const resumeDeLAide = a.getByText("Aide pour cette étape", { exact: true });
  await activer(a, menu, "Shift+Tab");
  await expect(a.locator("#menu-du-coffre")).toHaveAttribute("open", "");
  await activer(a, resumeDeLAide);
  await expect(a.locator("#parcours-attente-annoncee")).toBeVisible();
  await activer(a, resumeDeLAide);
  await activer(a, menu, "Shift+Tab");
  await expect(a.locator("#menu-du-coffre")).not.toHaveAttribute("open", "");
  // La même session Rails reste ouverte après les deux bascules de l'aide.
  await expect(libelle).toBeVisible();
  await saisir(a, libelle, "Une note écrite au clavier");
  await activer(a, rails.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(
    rails.getByRole("heading", { name: "Une note écrite au clavier", exact: true }),
  ).toBeVisible({ timeout: 120_000 });
  const rappel = bouton(a, "Enregistrer mon code de récupération");
  await expect(rappel).toBeEnabled({ timeout: 120_000 });
  // Le dernier lien de Rails doit rendre le focus au rappel de la coquille au Tab suivant.
  await tabuler(a, rails.getByRole("link", { name: "Retour", exact: true }));
  await a.keyboard.press("Tab");
  await expect(rappel).toBeFocused();
  await a.keyboard.press("Enter");
  await attendre(a, "Recevoir votre code de récupération");
  chronologie.etape("feuille-apres-premiere-action-clavier");
  await activer(a, bouton(a, "Afficher mon code de récupération"));
  await attendre(a, "Recopier votre code de récupération");
  const code = (await a.getByText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){6}$/).textContent()).trim();
  const consigne = await a.getByText(/Numéro de feuille à noter à côté du code/).textContent();
  const version = /: (\d+)\./.exec(consigne)[1];
  // #239 : la feuille s'éprouve en verrouillant, puis en rouvrant par son code — au clavier aussi.
  await activer(a, bouton(a, "J'ai recopié mon code"));
  await attendre(a, "Vérifier votre code de récupération");
  {
    // Le verrouillage recharge la coquille : on attend le NOUVEAU document (#239).
    const recharge = a.waitForEvent("load");
    await activer(a, bouton(a, "Verrouiller mon coffre"));
    await recharge;
  }
  const champDuCode = a.getByLabel("Code de récupération", { exact: true });
  await expect(champDuCode).toBeVisible({ timeout: 120_000 });
  await a.waitForLoadState("load");
  await saisir(a, champDuCode, "0000-0000-0000-0000-0000-0000-0000");
  await expect(bouton(a, "Ouvrir mon coffre avec le code")).toBeDisabled();
  await saisir(a, champDuCode, code);
  await a.keyboard.press("Enter");
  await continuerParLeMenu(a, "Continuer : Verrouiller et rouvrir");
  await expect(a.locator("#rappel-de-recuperation")).toBeHidden();
  await attendre(a, "Verrouiller votre coffre");
  chronologie.etape("5-verrouillage-clavier");
  {
    // Le verrouillage recharge la coquille : on attend le NOUVEAU document (#239).
    const recharge = a.waitForEvent("load");
    await activer(a, bouton(a, "Verrouiller mon coffre"));
    await recharge;
  }
  await attendre(a, "Rouvrir votre coffre");
  const secret = a.getByLabel("Votre phrase", { exact: true });
  await saisir(a, secret, "cette phrase publique ne correspond pas au coffre");
  await activer(a, bouton(a, "Ouvrir mon coffre"));
  await expect(a.getByRole("alert")).toContainText("n'ouvre pas ce coffre", { timeout: 120_000 });
  // La bonne phrase rouvre : la feuille éprouvée à l'étape 3 ne se redemande pas (#239).
  await saisir(a, secret, phrase);
  await activer(a, bouton(a, "Ouvrir mon coffre"));
  await continuerParLeMenu(a, "Continuer : Sauvegarder votre coffre");
  await attendre(a, "Sauvegarder votre coffre");
  chronologie.etape("6-sauvegarde-clavier");
  const fichier = testInfo.outputPath("coffre-clavier.rbvault");
  const telechargement = a.waitForEvent("download", { timeout: 180_000 });
  await activer(a, bouton(a, "Sauvegarder mon coffre"));
  await (await telechargement).saveAs(fichier);
  // #269 (c2c2bc5, `MESSAGES.sauvegardeEnregistree`) : la sauvegarde dit sa TAILLE une fois faite ; « Sauvegarde
  // prête. » n'est plus dite que si la taille est inconnue. Même exigence : le message de fin se voit.
  await expect(
    a.getByText(/^Sauvegarde de \d+ Mo enregistrée dans votre dossier de téléchargements/),
  ).toBeVisible({ timeout: 180_000 });
  await continuerParLeMenu(a, "Continuer : Restaurer sur un autre appareil");
  await a.close();
  const b = await context.newPage();
  await b.goto(`${E2E_ORIGIN_COQUILLE_B}/index.html`);
  await attendre(b, "Créer votre coffre");
  chronologie.etape("7-restauration-clavier");
  await activer(b, bouton(b, "J'ai déjà une sauvegarde"));
  await attendre(b, "Restaurer une sauvegarde");
  const entree = b.getByLabel("Fichier de sauvegarde", { exact: true });
  await tabuler(b, entree);
  // Le fichier est remis par Playwright au contrôle natif ; le dialogue du système n'est pas pilotable en CI.
  await entree.setInputFiles(fichier);
  await activer(b, bouton(b, "Restaurer ma sauvegarde sur cet appareil"));
  await attendre(b, "Récupérer votre coffre avec le code");
  chronologie.etape("8-recuperation-clavier");
  await saisir(
    b,
    b.getByLabel("Numéro de feuille noté sur votre feuille (facultatif)", { exact: true }),
    version,
  );
  await saisir(b, b.getByLabel("Code de récupération", { exact: true }), code);
  await activer(b, bouton(b, "Ouvrir mon coffre avec le code"));
  await continuerParLeMenu(b, "Continuer : Révoquer en urgence");
  await attendre(b, "Révoquer en urgence");
  chronologie.etape("9-revocation-clavier");
  await activer(b, bouton(b, "Révoquer tous les autres moyens d'ouvrir ce coffre"));
  // La confirmation s'atteint et se joue au clavier (#265) : le focus y est posé sur « Annuler », la
  // sortie sûre ; « Oui » est le bouton suivant dans l'ordre de tabulation.
  await expect(bouton(b, "Annuler")).toBeFocused();
  // Échap annule, et le focus revient au geste qui avait ouvert la confirmation.
  await b.keyboard.press("Escape");
  await expect(bouton(b, "Révoquer tous les autres moyens d'ouvrir ce coffre")).toBeFocused();
  await b.keyboard.press("Enter");
  await expect(bouton(b, "Annuler")).toBeFocused();
  await b.keyboard.press("Tab");
  await expect(bouton(b, "Oui, révoquer les autres moyens")).toBeFocused();
  await b.keyboard.press("Enter");
  await attendre(b, "Parcours terminé");
  // « Revenir à mon application » est atteint au clavier, et mène à l'accueil (#239).
  await activer(b, bouton(b, "Revenir à mon application"));
  await attendre(b, "Votre application");
  await activer(b, b.getByText("Où suis-je ?", { exact: true }));
  await expect(b.getByRole("listitem")).toHaveCount(9);
});
