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

import { createHash } from "node:crypto";

import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";
import { lireLaProgression } from "../support/progression-du-parcours.mjs";
import { expect, test } from "../support/test.mjs";

const PHRASE = "une phrase de sauvegarde assez longue pour la calibration";
const DELAI = 60_000;
const OCTETS_DU_DISQUE = 16 * 512;
const GRAINE = Buffer.alloc(OCTETS_DU_DISQUE, 0x42);
const FORME_DU_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
const RECEVOIR = "Recevoir votre code de récupération";
const RECOPIER = "Recopier votre code de récupération";
const VERIFIER = "Vérifier votre code de récupération";
const TRAVAILLER = "Travailler dans l'application";
const SAUVEGARDER = "Sauvegarder votre coffre";

const ecran = (page, titre) => page.getByRole("heading", { level: 2, name: titre, exact: true });
const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });
const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

/** Une application de banc ; `precedent` : la version d'avant, encore servie. */
function descripteur({ id = "sauvegarde-test", version = "1.0.0", precedent = null } = {}) {
  const paquet = (lettre) => ({ nom: "p.ext4", octets: 4096, sha256: lettre.repeat(64) });
  return {
    descripteurVersion: 3,
    application: { id, version, schema: "20260101000002" },
    runtime: { version: "0.1.0" },
    rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
    paquet: paquet("b"),
    graine: {
      nom: "graine-de-sauvegarde.ext4",
      octets: OCTETS_DU_DISQUE,
      sha256: createHash("sha256").update(GRAINE).digest("hex"),
      disqueOctets: OCTETS_DU_DISQUE,
    },
    ...(precedent === null
      ? {}
      : {
          precedent: {
            application: { id, version: precedent, schema: "20260101000002" },
            paquet: { ...paquet("d"), nom: "p-avant.ext4" },
          },
        }),
    boot: {
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoireOctets: 33554432,
      kernel: "k",
      initrd: "i",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      empreintes: EMPREINTES_DU_BOOT_D_EPREUVE,
    },
    prefixeDesArtefacts: "/artifacts/sauvegarde-test/",
  };
}

/** Sert l'application ; `servie.descripteur` se change en cours d'épreuve. */
async function servirLApplication(contexte) {
  const servie = { descripteur: descripteur() };
  await contexte.route("**/artifacts/application.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(servie.descripteur),
    }),
  );
  await contexte.route("**/artifacts/sauvegarde-test/graine-de-sauvegarde.ext4", (route) =>
    route.fulfill({ status: 200, contentType: "application/octet-stream", body: GRAINE }),
  );
  return servie;
}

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

test("« Revenir à mon application » annule la demande : ouvrir ensuite par le code ne sauvegarde rien", async ({
  page,
  context,
}) => {
  await servirLApplication(context);
  const fichiers = compterLesFichiers(page);
  await coffreInstalleSansCode(page);
  await bouton(page, "Continuer : Verrouiller et rouvrir").click();
  await verrouillerEtRecharger(page);
  await ouvrirParLaPhrase(page);
  await bouton(page, "Sauvegarder mon coffre").click({ timeout: DELAI });
  await exigerLeCodeDAbord(page, fichiers);
  await bouton(page, "Revenir à mon application").click();
  await expect(ecran(page, TRAVAILLER)).toBeVisible();
  await expect.poll(async () => (await lireLaProgression(page)).sauvegardeDemandee).toBe(false);
  expect(fichiers).toHaveLength(0);
});
