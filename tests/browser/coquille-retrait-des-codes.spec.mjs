// RETIRER LES AUTRES CODES DE RÉCUPÉRATION depuis la coquille RÉELLE (#218, ADR 0061).
//
// Ce que cette suite mesure sur OPFS réel (trois moteurs : Chromium, Firefox, limite WebKit) :
//  1. créer deux codes de récupération, retirer l'ancien en présentant le code gardé via la
//     confirmation en deux temps (Échap annule, « Oui » efface le champ et ferme le lien `blob:`
//     de sauvegarde), vérifier que la phrase ET le code gardé rouvrent, et que le code retiré est
//     refusé sous `VAULT_ENVELOPPE_CLE_REFUSEE` ;
//  2. sur DEUX ORIGINES réelles (`127.0.0.1` → `localhost`) : sauvegarder après le retrait,
//     restaurer ailleurs, vérifier que le code gardé ouvre et que le code retiré est refusé.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import {
  etatsSansVolume,
  motifDeRefusDeCapacite,
  moteurDe,
} from "../support/refus-de-capacite.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { SHELL_ORIGIN, SHELL_PORT } from "../../src/spike/origin-topology.mjs";
import { ENVELOPPE_ERROR_CODES } from "../../src/vm/enveloppe/enveloppe-errors.mjs";

const AUTRE_ORIGINE = `http://localhost:${SHELL_PORT}`;
const PHRASE = "une phrase de retrait de codes assez longue pour la calibration";
const DELAI = 120_000;
const OCTETS_DU_DISQUE = 16 * 512;
const GRAINE = Buffer.alloc(OCTETS_DU_DISQUE, 0x42);
const EMPREINTE_DE_LA_GRAINE = createHash("sha256").update(GRAINE).digest("hex");

const DESCRIPTEUR = {
  descripteurVersion: 3,
  application: { id: "retrait-codes-test", version: "1.0.0", schema: "20260101000002" },
  runtime: { version: "0.1.0" },
  rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
  paquet: { nom: "p.ext4", octets: 4096, sha256: "b".repeat(64) },
  graine: {
    nom: "graine-de-retrait.ext4",
    octets: OCTETS_DU_DISQUE,
    sha256: EMPREINTE_DE_LA_GRAINE,
    disqueOctets: OCTETS_DU_DISQUE,
  },
  boot: {
    cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
    memoireOctets: 33554432,
    kernel: "k",
    initrd: "i",
    bios: "seabios.bin",
    vgaBios: "vgabios.bin",
    empreintes: EMPREINTES_DU_BOOT_D_EPREUVE,
  },
  prefixeDesArtefacts: "/artifacts/retrait-codes-test/",
};

async function servirLApplication(contexte) {
  await contexte.route("**/artifacts/application.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(DESCRIPTEUR),
    }),
  );
  await contexte.route(`**${DESCRIPTEUR.prefixeDesArtefacts}${DESCRIPTEUR.graine.nom}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      body: GRAINE,
    }),
  );
}

const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

async function ouvrirLaCoquille(page, origine = SHELL_ORIGIN) {
  await page.goto(new URL("/index.html?vue=complete", origine).toString(), { waitUntil: "commit" });
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", /prete|sans-cadre/, {
    timeout: DELAI,
  });
}

async function exigerLaLimiteDuMoteur(page) {
  if (moteurDe(page) !== "webkit") return false;
  expect(etatsSansVolume(page)).toContain((await releve(page)).etat);
  await page.click("#sauvegarder-le-coffre");
  await expect(page.locator("#portabilite-refus")).toContainText(motifDeRefusDeCapacite(page), {
    timeout: DELAI,
  });
  return true;
}

async function attendreLEtat(page, etat) {
  await expect.poll(async () => (await releve(page)).etat, { timeout: DELAI }).toBe(etat);
}

async function ouvrirParLaPhrase(page) {
  await page.fill("#saisie-phrase", PHRASE);
  await page.click("#ouvrir-par-phrase");
}

async function creerLaFeuille(page) {
  await page.click("#creer-recuperation");
  await expect(page.locator("#feuille-code")).not.toBeEmpty({ timeout: DELAI });
  const version = (await page.locator("#feuille-version").textContent()).match(/\d+/)[0];
  return { code: (await page.locator("#feuille-code").textContent()).trim(), version };
}

async function ouvrirParLeCode(page, { code, version }) {
  await page.fill("#ancre-version", version);
  await page.fill("#saisie-code", code);
  await expect(page.locator("#ouvrir-par-code")).toBeEnabled();
  await page.click("#ouvrir-par-code");
}

// La sauvegarde n'est acceptée qu'une fois l'inventaire RELU (#490) : l'état « ouvert » est publié avant.
// La vue de la révocation n'offre son geste qu'après l'acceptation de cette lecture : c'est le signal.
async function sauvegarderLeCoffre(page) {
  const telechargement = page.waitForEvent("download", { timeout: DELAI });
  telechargement.catch(() => {});
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  await page.click("#sauvegarder-le-coffre");
  return telechargement;
}

// Retient, dans la page, les demandes d'inventaire envoyées au Worker tant que `retenir` est posé.
async function instrumenterLInventaire(page) {
  await page.addInitScript(() => {
    const envoyer = MessagePort.prototype.postMessage;
    const retenues = [];
    window.__inventaire = {
      retenir: false,
      relacher() {
        this.retenir = false;
        for (const envoi of retenues.splice(0)) envoi();
        return true;
      },
    };
    MessagePort.prototype.postMessage = function (message, ...reste) {
      const envoi = () => envoyer.call(this, message, ...reste);
      const retenue =
        window.__inventaire.retenir && message?.type === "vault.coquille.inventaire-prive";
      if (retenue) retenues.push(envoi);
      else envoi();
    };
  });
}

async function installerLApplication(page) {
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).not.toHaveText(/au-repos|demarrage-en-cours/, {
    timeout: DELAI,
  });
}

test("#218 : retirer les autres codes garde la phrase et le code gardé, ferme le lien blob: et refuse le code retiré", async ({
  browser,
}) => {
  const contexte = await browser.newContext({ acceptDownloads: true });
  await servirLApplication(contexte);
  const page = await contexte.newPage();

  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) {
    await contexte.close();
    return;
  }

  // 1. Créer le coffre, installer l'application, et générer un premier code.
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  await installerLApplication(page);
  const feuille1 = await creerLaFeuille(page);

  // 2. Recharger et rouvrir par la phrase pour ajouter un second code.
  await ouvrirLaCoquille(page);
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille2 = await creerLaFeuille(page);

  // 3. Vérifier le second code, sans quoi rien ne se sauvegarde (#609), puis sauvegarder pour ouvrir un lien `blob:` sur la page (constat MEDIUM-1).
  await ouvrirLaCoquille(page);
  await ouvrirParLeCode(page, feuille2);
  const telechargement = await sauvegarderLeCoffre(page);
  await telechargement.path();
  await expect(page.locator("#sauvegarde-lien")).toBeVisible({ timeout: DELAI });

  // 4. Confirmation en deux temps : Échap annule sans rien envoyer.
  await page.fill("#saisie-code-garde", feuille2.code);
  await page.click("#demander-retrait-codes");
  await expect(page.locator("#retrait-codes-confirmation")).toBeVisible();
  await expect(page.locator("#retrait-codes-annuler")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#retrait-codes-confirmation")).toBeHidden();
  await expect(page.locator("#retrait-codes-etat")).toHaveText("retrait-codes:au-repos");

  // 5. Confirmer le retrait : champ vidé, lien blob: fermé, version avancée.
  await page.click("#demander-retrait-codes");
  await page.click("#retrait-codes-oui");
  await expect(page.locator("#retrait-codes-etat")).toHaveText(
    /^retrait-codes:fait:version-\d+:retires-1$/,
    { timeout: DELAI },
  );
  await expect(page.locator("#saisie-code-garde")).toHaveValue("");
  await expect(page.locator("#sauvegarde-lien")).toBeHidden();
  const bilan = (await releve(page)).portabilite.retraitDesCodes;
  expect(bilan.nombreRetires).toBe(1);
  expect(bilan.restants.phrase).toBe(1);
  expect(bilan.restants.recuperation).toBe(1);
  const nouvelleVersion = String(bilan.versionEnveloppe);

  // 6. La PHRASE ouvre toujours le coffre après rechargement.
  await ouvrirLaCoquille(page);
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);

  // 7. Le code RETIRÉ (feuille1) est refusé sous VAULT_ENVELOPPE_CLE_REFUSEE.
  await ouvrirLaCoquille(page);
  await ouvrirParLeCode(page, { code: feuille1.code, version: "" });
  await expect(page.locator("#deverrouillage-refus")).toContainText(
    ENVELOPPE_ERROR_CODES.cleRefusee,
    { timeout: DELAI },
  );

  // 8. Le code GARDÉ (feuille2) ouvre avec le nouveau numéro de feuille.
  await ouvrirParLeCode(page, { code: feuille2.code, version: nouvelleVersion });
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);

  // 9. Deux origines réelles : sauvegarder après retrait, restaurer sur localhost, vérifier code gardé vs retiré.
  const telechargementApres = await sauvegarderLeCoffre(page);
  const cheminArchive = await telechargementApres.path();
  const octetsArchive = await readFile(cheminArchive);

  const autrePage = await contexte.newPage();
  await ouvrirLaCoquille(autrePage, AUTRE_ORIGINE);
  await autrePage.setInputFiles("#archive-a-restaurer", {
    name: "coffre-apres-retrait.rbvault",
    mimeType: "application/octet-stream",
    buffer: octetsArchive,
  });
  await autrePage.click("#restaurer-le-coffre");
  await expect(autrePage.locator("#portabilite-etat")).toHaveText(/^portabilite:restauree:/, {
    timeout: DELAI,
  });

  // Sur la seconde origine : le code retiré est refusé, le code gardé ouvre.
  await ouvrirParLeCode(autrePage, { code: feuille1.code, version: "" });
  await expect(autrePage.locator("#deverrouillage-refus")).toContainText(
    ENVELOPPE_ERROR_CODES.cleRefusee,
    { timeout: DELAI },
  );
  await ouvrirParLeCode(autrePage, { code: feuille2.code, version: "" });
  await attendreLEtat(autrePage, ETATS_DU_VOLUME.ouvert);

  await contexte.close();
});

test("#490 : la sauvegarde attend la relecture de l'inventaire retenue après l'ouverture", async ({
  browser,
}) => {
  const contexte = await browser.newContext({ acceptDownloads: true });
  await servirLApplication(contexte);
  const page = await contexte.newPage();
  await instrumenterLInventaire(page);

  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) {
    await contexte.close();
    return;
  }

  // Une sauvegarde demande une application installée et un code vérifié (#609) : créer le coffre, puis
  // le rouvrir par son code.
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille = await creerLaFeuille(page);
  await installerLApplication(page);
  await ouvrirLaCoquille(page);

  await page.evaluate(() => (window.__inventaire.retenir = true));
  await ouvrirParLeCode(page, feuille);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  await expect(page.locator('[data-impose="chargement"]')).toBeVisible();

  const sauvegarde = sauvegarderLeCoffre(page);
  sauvegarde.catch(() => {});
  // Laisser à un clic prématuré le temps de partir avant de relâcher la lecture : c'est l'ordre forcé.
  await Promise.race([sauvegarde, page.waitForTimeout(2_000)]);
  await page.evaluate(() => window.__inventaire.relacher());

  await expect(page.locator("#portabilite-etat")).toHaveText(/^portabilite:sauvegarde-prete:/, {
    timeout: DELAI,
  });
  await expect(page.locator("#portabilite-refus")).toHaveText("");
  await (await sauvegarde).path();
  await contexte.close();
});

test("#218 : en mode parcours (accueil), le bloc retirer-codes n'apparaît qu'à partir de deux codes", async ({
  browser,
}) => {
  const contexte = await browser.newContext();
  const page = await contexte.newPage();

  // Préparer un coffre avec 1 code, puis 2 codes en vue complète, puis visiter l'accueil du parcours.
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) {
    await contexte.close();
    return;
  }
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille1 = await creerLaFeuille(page);

  // Éprouver feuille1 pour atteindre l'accueil (visite terminée).
  await ouvrirLaCoquille(page);
  await ouvrirParLeCode(page, feuille1);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  await page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const handle = await racine.getFileHandle("parcours.json", { create: true });
    const flux = await handle.createWritable();
    await flux.write(
      JSON.stringify({
        version: 2,
        etapeAtteinte: 9,
        origine: "creation",
        code: { rendu: true, version: 2 },
        feuilleEprouvee: true,
        visiteTerminee: true,
        revocationFaite: false,
      }),
    );
    await flux.close();
  });

  // Avec 1 seul code : rouvrir en mode parcours -> accueil -> retirer-codes CACHÉ.
  await page.goto(new URL("/index.html", SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await expect(page.locator("#saisie-phrase")).toBeVisible({ timeout: DELAI });
  await ouvrirParLaPhrase(page);
  if (moteurDe(page) === "firefox") {
    // Sous Firefox, l'étape 4 affiche « Travailler dans l'application » (LIMITE_DE_FIREFOX, ADR 0038).
    await expect(page.locator("#parcours-titre")).toHaveText("Travailler dans l'application", {
      timeout: DELAI,
    });
    await expect(page.locator('[data-bloc="retirer-codes"]')).toBeHidden();
    await contexte.close();
    return;
  }
  await expect(page.locator("#parcours-titre")).toHaveText("Votre application", { timeout: DELAI });
  await expect(page.locator('[data-bloc="retirer-codes"]')).toBeHidden();

  // Ajouter un 2e code en vue complète, puis revenir à l'accueil en mode parcours -> retirer-codes VISIBLE.
  await ouvrirLaCoquille(page);
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille2 = await creerLaFeuille(page);

  await page.goto(new URL("/index.html", SHELL_ORIGIN).toString(), { waitUntil: "commit" });
  await expect(page.locator("#saisie-phrase")).toBeVisible({ timeout: DELAI });
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#parcours-titre")).toHaveText("Votre application", { timeout: DELAI });
  await expect(page.locator('[data-bloc="retirer-codes"]')).toBeVisible({ timeout: DELAI });

  // Retirer l'ancien code depuis l'accueil -> retour à 1 code -> bloc de nouveau CACHÉ et réussite affichée.
  await page.fill("#saisie-code-garde", feuille2.code);
  await page.click("#demander-retrait-codes");
  await page.click("#retrait-codes-oui");
  await expect(page.locator("#parcours-reussite")).toContainText("retiré", { timeout: DELAI });
  await expect(page.locator('[data-bloc="retirer-codes"]')).toBeHidden({ timeout: DELAI });

  await contexte.close();
});
