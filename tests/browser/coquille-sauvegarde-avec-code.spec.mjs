// PAS DE SAUVEGARDE SANS CODE DE RÉCUPÉRATION VÉRIFIÉ (#609), sur la coquille réelle, par les clics
// d'une personne.
//
// Une archive faite sans code ne s'ouvre nulle part ailleurs : elle était annoncée réussie, puis
// refusée à la restauration. Chaque chemin qui mène à une sauvegarde est donc joué ici SANS code
// vérifié — l'étape 6, le menu « Coffre », l'accueil, « Sauvegarder d'abord », un refus de démarrer,
// la vue complète. Aucun ne remet de fichier avant que la personne ait RESSAISI son code ; la
// sauvegarde demandée se fait ensuite d'elle-même, et le fichier se restaure dans un profil vierge.
//
// Aucune machine virtuelle : la coquille INSTALLE un petit disque, le boot échoue faute de noyau, et
// l'application « démarrée » du menu est une ligne d'état simulée. Que Rails RELISE sa donnée après ce
// chemin est prouvé par `tests/e2e/mise-a-jour-du-paquet.spec.mjs`, sur l'image de référence.

import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { descripteur, servirLApplication } from "../support/application-installable.mjs";
import { lireLaProgression } from "../support/progression-du-parcours.mjs";
import { expect, test } from "../support/test.mjs";

const PHRASE = "une phrase de sauvegarde assez longue pour la calibration";
const DELAI = 60_000;
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
const RECEVOIR = "Recevoir votre code de récupération";
const RECOPIER = "Recopier votre code de récupération";
const VERIFIER = "Vérifier votre code de récupération";
const TRAVAILLER = "Travailler dans l'application";
const SAUVEGARDER = "Sauvegarder votre coffre";

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

/** Tous les fichiers que cette page a remis au navigateur. */
function compterLesFichiers(page) {
  const fichiers = [];
  page.on("download", (fichier) => fichiers.push(fichier));
  return fichiers;
}

async function ouvrirLaCoquille(page, requete = "") {
  await page.goto(new URL(`/index.html${requete}`, SHELL_ORIGIN).toString(), {
    waitUntil: "commit",
  });
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
}

/** La progression est ÉCRITE avant tout changement de page : elle l'est après l'affichage (#631). */
async function attendreLEcriture(page) {
  await expect(page.locator("#parcours-progression-etat")).toHaveText("progression:ecrite");
}

async function ouvrirParLaPhrase(page, libelle = "Ouvrir mon coffre") {
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, libelle).click();
}

/** Un coffre neuf, son application INSTALLÉE, aucun code : ce qu'a une personne au premier jour. */
async function coffreInstalleSansCode(page) {
  await ouvrirLaCoquille(page);
  await bouton(page, "Commencer").click();
  await ouvrirParLaPhrase(page, "Créer mon coffre");
  await expect(ecran(page, TRAVAILLER)).toBeVisible({ timeout: DELAI });
  await bouton(page, "Démarrer l'application").click();
  await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, {
    timeout: DELAI,
  });
  await attendreLEcriture(page);
}

async function verrouillerEtRecharger(page) {
  await attendreLEcriture(page);
  await verrouiller(page);
}

/** Verrouille depuis un écran où la progression n'a rien eu à écrire. */
async function verrouiller(page) {
  const recharge = page.waitForEvent("load");
  await bouton(page, "Verrouiller mon coffre").click();
  await recharge;
}

/** Reçoit un code : l'affiche, et le lit comme la personne le recopie. */
async function recevoirLeCode(page) {
  await bouton(page, "Afficher mon code de récupération").click();
  await expect(ecran(page, RECOPIER)).toBeVisible({ timeout: DELAI });
  return ((await page.getByText(FORME_DU_CODE).textContent()) ?? "").trim();
}

/** Ressaisit le code après le verrouillage. `fichiers` est vide jusqu'au dernier clic. */
async function ressaisirLeCode(page, code, fichiers) {
  await verrouillerEtRecharger(page);
  const champ = page.getByLabel("Code de récupération", { exact: true });
  await expect(champ).toBeVisible({ timeout: DELAI });
  await expect(page.getByText(/La sauvegarde se fera ensuite/)).toBeVisible();
  await champ.fill(code);
  expect(fichiers, "aucun fichier avant la vérification du code").toHaveLength(0);
  await bouton(page, "Ouvrir mon coffre avec le code").click();
}

/** La sauvegarde demandée part d'elle-même, une seule fois. Rend le chemin du fichier. */
async function sauvegardeRemise(page, fichiers) {
  await expect(ecran(page, SAUVEGARDER)).toBeVisible({ timeout: DELAI });
  await expect(page.locator("#parcours-reussite")).toContainText("Sauvegarde", { timeout: DELAI });
  expect((await releve(page)).portabilite.sauvegarde.recuperationEmportee).toBe(true);
  expect(fichiers).toHaveLength(1);
  return fichiers[0].path();
}

/** Le clic n'a remis aucun fichier : il a mené au code, et l'écran dit pourquoi. */
async function exigerLeCodeDAbord(page, fichiers) {
  await expect
    .poll(async () => fichiers.length > 0 || (await ecran(page, RECEVOIR).isVisible()), {
      timeout: DELAI,
    })
    .toBe(true);
  expect(fichiers, "aucun fichier sans code vérifié").toHaveLength(0);
  await expect(page.getByText(/La sauvegarde se fera ensuite/)).toBeVisible();
}

/** Le chemin entier depuis l'annonce du code jusqu'au fichier. */
async function recevoirVerifierSauvegarder(page, fichiers) {
  const code = await recevoirLeCode(page);
  await bouton(page, "J'ai recopié mon code").click();
  await expect(ecran(page, VERIFIER)).toBeVisible();
  expect(fichiers, "un code affiché n'est pas un code vérifié").toHaveLength(0);
  await ressaisirLeCode(page, code, fichiers);
  return { code, chemin: await sauvegardeRemise(page, fichiers) };
}

/** Restaure dans un profil VIERGE et rend le relevé, coffre ouvert par le code. */
async function restaurerAilleurs(browser, chemin, code) {
  const profil = await browser.newContext();
  try {
    await servirLApplication(profil);
    const page = await profil.newPage();
    await ouvrirLaCoquille(page);
    await bouton(page, "J'ai déjà une sauvegarde").click();
    await page.getByLabel("Fichier de sauvegarde", { exact: true }).setInputFiles(chemin);
    await bouton(page, "Restaurer ma sauvegarde sur cet appareil").click();
    await expect(ecran(page, "Récupérer votre coffre avec le code")).toBeVisible({
      timeout: DELAI,
    });
    await page.getByLabel("Code de récupération", { exact: true }).fill(code);
    await bouton(page, "Ouvrir mon coffre avec le code").click();
    await expect.poll(async () => (await releve(page)).etat, { timeout: DELAI }).toBe("ouvert");
    return (await releve(page)).portabilite.restauration;
  } finally {
    await profil.close();
  }
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "l'application ne démarre que sous Chromium (ADR 0038)");
  test.setTimeout(180_000);
});

test("étape 6 : sans code, aucun fichier ; le code reçu et ressaisi, la sauvegarde part et se restaure dans un profil vierge", async ({
  page,
  context,
  browser,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await expect(ecran(page, SAUVEGARDER)).toBeVisible({ timeout: DELAI });

  await bouton(page, "Sauvegarder mon coffre").click();
  await exigerLeCodeDAbord(page, fichiers);
  const { code, chemin } = await recevoirVerifierSauvegarder(page, fichiers);
  const { empreinte } = (await releve(page)).portabilite.sauvegarde;

  const restauration = await restaurerAilleurs(browser, chemin, code);
  expect(restauration.empreinteRelue, "le disque restauré est celui du départ").toBe(empreinte);

  // Code vérifié : la sauvegarde suivante part au premier clic.
  await bouton(page, "Sauvegarder mon coffre").click();
  await expect.poll(() => fichiers.length, { timeout: DELAI }).toBe(2);
});

test("menu « Coffre » : l'application reste affichée pendant que la personne reçoit son code", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  await page.evaluate(() => {
    const rapport = JSON.parse(document.querySelector("#coquille-rapport").textContent);
    rapport.application = { demarree: true };
    document.querySelector("#coquille-rapport").textContent = JSON.stringify(rapport);
    document.querySelector("#cycle-etat").textContent = "cycle:application-demarree";
  });
  await page.locator("#menu-du-coffre > summary").click();
  await page
    .locator("#gestes-du-panneau")
    .getByRole("button", { name: /^Sauvegarder/ })
    .click();
  await exigerLeCodeDAbord(page, fichiers);
  await expect(page.locator("html")).toHaveAttribute("data-travail-pret", "true");
  await recevoirVerifierSauvegarder(page, fichiers);
});

test("accueil : la visite finie ne dispense pas du code", async ({ page, context }) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  const progression = await lireLaProgression(page);
  await page.evaluate(
    async (texte) => {
      const racine = await navigator.storage.getDirectory();
      const flux = await (await racine.getFileHandle("parcours.json")).createWritable();
      await flux.write(texte);
      await flux.close();
    },
    JSON.stringify({ ...progression, etapeAtteinte: 9, visiteTerminee: true }),
  );
  await ouvrirLaCoquille(page, "?etape=4");
  await ouvrirParLaPhrase(page);
  await expect(ecran(page, "Votre application")).toBeVisible({ timeout: DELAI });
  await bouton(page, "Sauvegarder mon coffre").click();
  await exigerLeCodeDAbord(page, fichiers);
  await recevoirVerifierSauvegarder(page, fichiers);
});

test("« Sauvegarder d'abord » avant une mise à jour : le code, puis le fichier, et la mise à jour reste proposée", async ({
  page,
  context,
}) => {
  const servie = await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  servie.descripteur = descripteur({ version: "1.1.0", precedent: "1.0.0" });
  await ouvrirLaCoquille(page);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Sauvegarder d'abord").click({ timeout: DELAI });
  await exigerLeCodeDAbord(page, fichiers);
  await recevoirVerifierSauvegarder(page, fichiers);
  await bouton(page, "Revenir à mon application").click();
  await expect(bouton(page, "Mettre à jour l'application")).toBeVisible();
});

test("application refusée à cette adresse : le coffre se met encore à l'abri, code compris", async ({
  page,
  context,
}) => {
  const servie = await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  servie.descripteur = descripteur({ id: "une-autre-application" });
  await ouvrirLaCoquille(page);
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#parcours-refus")).toContainText("une autre application", {
    timeout: DELAI,
  });
  await bouton(page, "Sauvegarder mon coffre").click();
  await exigerLeCodeDAbord(page, fichiers);
  await recevoirVerifierSauvegarder(page, fichiers);
});

test("vue complète : le refus dit d'abord le code, et le Worker ne remet aucune archive", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  await ouvrirLaCoquille(page, "?vue=complete");
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  await page.click("#sauvegarder-le-coffre");
  await expect(page.locator("#portabilite-etat")).toHaveText(
    `portabilite:sauvegarde-refusee:${C.sauvegardeSansCode}`,
    { timeout: DELAI },
  );
  await expect(page.locator("#portabilite-refus")).toContainText("code de récupération");
  expect(fichiers).toHaveLength(0);
});

test("un code perdu avant d'être ressaisi ne compte pas : le nouveau code se vérifie, puis la sauvegarde part", async ({
  page,
  context,
  browser,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Sauvegarder mon coffre").click({ timeout: DELAI });
  await exigerLeCodeDAbord(page, fichiers);
  await recevoirLeCode(page);
  await attendreLEcriture(page);

  // La page se recharge, la feuille est perdue : la personne en demande une autre.
  await page.reload({ waitUntil: "commit" });
  await expect(ecran(page, VERIFIER)).toBeVisible({ timeout: DELAI });
  await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
  await ouvrirParLaPhrase(page);
  await exigerLeCodeDAbord(page, fichiers);
  const { code, chemin } = await recevoirVerifierSauvegarder(page, fichiers);
  await restaurerAilleurs(browser, chemin, code);
});

test("un code remis mais jamais ressaisi ne suffit pas : « Sauvegarder d'abord » le fait ressaisir", async ({
  page,
  context,
}) => {
  const servie = await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await ouvrirLaCoquille(page, "?vue=complete");
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  await page.click("#creer-recuperation");
  await expect(page.locator("#feuille-code")).toHaveText(FORME_DU_CODE, { timeout: DELAI });
  const code = (await page.locator("#feuille-code").textContent()).trim();
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(/^cycle:demarrage-refuse/, {
    timeout: DELAI,
  });

  servie.descripteur = descripteur({ version: "1.1.0", precedent: "1.0.0" });
  await ouvrirLaCoquille(page);
  await bouton(page, "Choisir un autre moyen d'ouvrir mon coffre").click();
  await ouvrirParLaPhrase(page);
  await bouton(page, "Sauvegarder d'abord").click({ timeout: DELAI });
  await expect
    .poll(async () => fichiers.length > 0 || (await ecran(page, VERIFIER).isVisible()), {
      timeout: DELAI,
    })
    .toBe(true);
  expect(fichiers, "aucun fichier sans code vérifié").toHaveLength(0);
  await ressaisirLeCode(page, code, fichiers);
  await sauvegardeRemise(page, fichiers);
});

/** La sauvegarde est demandée depuis l'étape 6, sans code : la personne arrive aux écrans du code. */
async function demanderDepuisLEtape6(page, fichiers) {
  await coffreInstalleSansCode(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Sauvegarder mon coffre").click({ timeout: DELAI });
  await expect(ecran(page, RECEVOIR)).toBeVisible({ timeout: DELAI });
  expect(fichiers, "aucun fichier sans code vérifié").toHaveLength(0);
}

async function recopierLeCode(page) {
  const code = await recevoirLeCode(page);
  await bouton(page, "J'ai recopié mon code").click();
  await expect(ecran(page, VERIFIER)).toBeVisible();
  return code;
}

const champDuCode = (page) => page.getByLabel("Code de récupération", { exact: true });

async function ouvrirParLeCode(page, code) {
  await champDuCode(page).fill(code, { timeout: DELAI });
  await bouton(page, "Ouvrir mon coffre avec le code").click();
  await expect.poll(async () => (await releve(page)).etat, { timeout: DELAI }).toBe("ouvert");
}

/** Une feuille recopiée, puis « Je n'ai plus cette feuille » : la demande attend, le retour est offert. */
async function arriverAuRetourOffert(page, fichiers) {
  await demanderDepuisLEtape6(page, fichiers);
  const code = await recopierLeCode(page);
  await verrouillerEtRecharger(page);
  await bouton(page, "Je n'ai plus cette feuille — afficher un nouveau code").click();
  await ouvrirParLaPhrase(page);
  await exigerLeCodeDAbord(page, fichiers);
  return code;
}

/** L'ouverture est finie et les gestes sont rouverts : une sauvegarde retenue serait déjà partie. */
async function exigerAucunFichier(page, fichiers, raison) {
  await expect(page.locator("#parcours-reussite")).not.toBeEmpty({ timeout: DELAI });
  await expect(page.locator("#verrouiller-le-coffre")).toBeEnabled({ timeout: DELAI });
  await page.waitForTimeout(1_500);
  await expect(page.locator("#portabilite-etat")).toHaveText("portabilite:au-repos");
  expect(fichiers, raison).toHaveLength(0);
}

test("deux onglets sur la saisie du code : un seul clic remet un seul fichier, dans l'onglet du clic", async ({
  page: a,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(a);
  await demanderDepuisLEtape6(a, fichiers);
  const code = await recopierLeCode(a);
  await verrouillerEtRecharger(a);
  await expect(a.getByText(/La sauvegarde se fera ensuite/)).toBeVisible({ timeout: DELAI });

  const b = await context.newPage();
  const fichiersDeB = compterLesFichiers(b);
  await ouvrirLaCoquille(b);
  await ouvrirParLeCode(b, code);
  await exigerAucunFichier(b, fichiersDeB, "l'onglet B n'a rien demandé");
  await b.close();

  await ouvrirParLeCode(a, code);
  await sauvegardeRemise(a, fichiers);
});

test("une demande annulée dans un onglet ne revient pas dans un autre, ni à la réouverture par le code", async ({
  page: a,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(a);
  const code = await arriverAuRetourOffert(a, fichiers);
  const b = await context.newPage();
  const fichiersDeB = compterLesFichiers(b);
  await ouvrirLaCoquille(b);

  await bouton(a, "Revenir à mon application").click();
  await expect(ecran(a, TRAVAILLER)).toBeVisible();
  // L'étape 4 n'offre pas « Verrouiller » : recharger la page referme le coffre.
  await a.reload({ waitUntil: "commit" });
  await ouvrirParLeCode(b, code);
  await exigerAucunFichier(b, fichiersDeB, "la demande annulée est revenue dans l'onglet B");
  await b.close();

  await ouvrirParLaPhraseOuLeCode(a, code);
  await exigerAucunFichier(a, fichiers, "la demande annulée est revenue");
});

/** L'écran verrouillé demande le code, ou l'offre derrière « J'ai oublié ma phrase ». */
async function ouvrirParLaPhraseOuLeCode(page, code) {
  const oubliee = bouton(page, "J'ai oublié ma phrase");
  await expect(oubliee.or(champDuCode(page)).first()).toBeVisible({ timeout: DELAI });
  if (await oubliee.isVisible()) await oubliee.click();
  await ouvrirParLeCode(page, code);
}

test("« Revenir à mon application » annule la demande : ouvrir ensuite par le code ne sauvegarde rien", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  const code = await arriverAuRetourOffert(page, fichiers);
  await bouton(page, "Revenir à mon application").click();
  await expect(ecran(page, TRAVAILLER)).toBeVisible();
  await page.reload({ waitUntil: "commit" });
  await ouvrirParLaPhraseOuLeCode(page, code);
  await exigerAucunFichier(page, fichiers, "la demande annulée est revenue");
});

test("la progression ne peut pas être écrite : la sauvegarde annoncée part quand même", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  const refuserLEcriture = () => {
    const ecrire = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...options) {
      if (this.name === "parcours.json") {
        return Promise.reject(new DOMException("refus de banc", "QuotaExceededError"));
      }
      return ecrire.apply(this, options);
    };
  };
  await coffreInstalleSansCode(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await expect(ecran(page, SAUVEGARDER)).toBeVisible({ timeout: DELAI });
  await attendreLEcriture(page);
  await page.addInitScript(refuserLEcriture);
  await page.evaluate(refuserLEcriture);

  await bouton(page, "Sauvegarder mon coffre").click();
  await exigerLeCodeDAbord(page, fichiers);
  const code = await recopierLeCode(page);
  await expect(page.locator("#parcours-progression-etat")).toHaveText(/^progression:non-ecrite/);
  await verrouiller(page);
  await ouvrirParLaPhraseOuLeCode(page, code);
  await sauvegardeRemise(page, fichiers);
});

test("la demande ne peut pas être gardée : rien n'est promis, et le bouton revient après la vérification", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("refus de banc", "QuotaExceededError");
    };
  });
  await demanderDepuisLEtape6(page, fichiers);
  const promesse = page.getByText(/se fera ensuite d'elle-même/);
  const consigne = page.getByText(/Après la vérification, cliquez sur/);
  await expect(consigne).toBeVisible();
  await expect(promesse).toHaveCount(0);
  const code = await recopierLeCode(page);
  await verrouillerEtRecharger(page);
  await expect(consigne).toBeVisible({ timeout: DELAI });
  await expect(promesse).toHaveCount(0);
  await ouvrirParLeCode(page, code);
  await expect(ecran(page, SAUVEGARDER)).toBeVisible({ timeout: DELAI });
  await exigerAucunFichier(page, fichiers, "aucune sauvegarde sans clic");
  await bouton(page, "Sauvegarder mon coffre").click();
  await sauvegardeRemise(page, fichiers);
});

test("un onglet dupliqué copie la demande : elle ne part que dans l'onglet du clic", async ({
  page: a,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(a);
  await demanderDepuisLEtape6(a, fichiers);
  const code = await recopierLeCode(a);
  await verrouillerEtRecharger(a);
  await expect(a.getByText(/La sauvegarde se fera ensuite/)).toBeVisible({ timeout: DELAI });

  // `window.open` copie `sessionStorage`, comme « Dupliquer l'onglet ».
  const ouverture = context.waitForEvent("page");
  await a.evaluate(() => void window.open(location.href));
  const b = await ouverture;
  const fichiersDeB = compterLesFichiers(b);
  await expect(b.getByText(/Après la vérification, cliquez sur/)).toBeVisible({ timeout: DELAI });
  await ouvrirParLeCode(b, code);
  await exigerAucunFichier(b, fichiersDeB, "la copie a remis un fichier");
  await b.close();
  await ouvrirParLeCode(a, code);
  await sauvegardeRemise(a, fichiers);
});

test("ouvrir par la phrase renonce à la sauvegarde annoncée, et l'écran le dit", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await demanderDepuisLEtape6(page, fichiers);
  await recopierLeCode(page);
  await verrouillerEtRecharger(page);
  await bouton(page, "Choisir un autre moyen d'ouvrir mon coffre").click();
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#parcours-reussite")).toContainText(
    "La sauvegarde n'a pas été faite",
    { timeout: DELAI },
  );
  await exigerAucunFichier(page, fichiers, "aucune sauvegarde sans code vérifié");
});
