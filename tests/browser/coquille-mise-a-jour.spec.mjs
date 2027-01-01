// Le BLOC « Mettre à jour l'application » et les REFUS de déphasage, sur les TROIS moteurs (#236 T2,
// ADR 0042 ; ADR 0040, note datée).
//
// Aucune machine virtuelle n'est démarrée : ce qui est mesuré ici est ce que la coquille DÉCIDE et
// MONTRE après le déverrouillage, avant tout boot. Le manifeste du coffre est posé dans l'OPFS de
// l'origine avant l'ouverture — c'est ce qu'y laisserait une installation antérieure —, et le
// descripteur est servi par interception. Le Worker de confiance est le vrai : il lit le manifeste,
// confronte, et publie sa décision ; un démarrage demandé ensuite REDÉCIDE de lui-même.
//
// Ce qui ne se mesure PAS ici : le boot qui migre, la note relue, la sauvegarde restaurée sur
// l'ancien paquet — `tests/e2e/mise-a-jour-du-paquet.spec.mjs`, sur l'image réelle.

import { expect, test } from "../support/test.mjs";
import { etatsSansVolume } from "../support/refus-de-capacite.mjs";

import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";
import { MESSAGES } from "../../src/coquille/textes-du-parcours.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";

const DELAI = 120_000;
const M = "20260101000002";
const N = "20260919000002";

async function releve(page) {
  return JSON.parse(await page.locator("#coquille-rapport").textContent());
}

/** Un descripteur admis : 1.1.0 (N) servi, 1.0.0 (M) en précédent si demandé. */
function descripteur({ precedent = true, id = "reference-essai" } = {}) {
  return {
    descripteurVersion: 3,
    application: { id, version: "1.1.0", schema: N },
    runtime: { version: "0.1.0" },
    rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
    paquet: { nom: "p110.ext4", octets: 4096, sha256: "b".repeat(64) },
    graine: { nom: "g.ext4", octets: 8192, sha256: "c".repeat(64), disqueOctets: 8192 },
    ...(precedent
      ? {
          precedent: {
            application: { id, version: "1.0.0", schema: M },
            paquet: { nom: "p100.ext4", octets: 4096, sha256: "d".repeat(64) },
          },
        }
      : {}),
    boot: {
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoireOctets: 33554432,
      kernel: "k",
      initrd: "i",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      empreintes: EMPREINTES_DU_BOOT_D_EPREUVE,
    },
    prefixeDesArtefacts: "/artifacts/essai/",
  };
}

/** Le manifeste qu'une installation antérieure aurait laissé à côté du volume `application`. */
function manifesteDuCoffre(app) {
  return new TextDecoder().decode(
    serializeManifest(
      createManifest({
        runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
        app,
        volumeSize: SECTOR_SIZE * 16,
        // L'identité du COFFRE (ADR 0039) : un manifeste qui en déclare une autre est un disque
        // d'un autre coffre, refusé dès le déverrouillage — ce n'est pas ce que ces épreuves mesurent.
        volume: { id: IDENTIFIANT_DU_COFFRE, algorithm: "aes-256-gcm" },
      }),
    ),
  );
}

async function deverrouillerParPhrase(page) {
  await page.fill("#saisie-phrase", "une phrase de scenario assez longue pour la calibration");
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).etat, { timeout: DELAI })
    .toBe(ETATS_DU_VOLUME.ouvert);
}

/**
 * Sert le descripteur, crée et verrouille le coffre, pose le manifeste, puis rouvre par la phrase.
 *
 * WebKit n'offre pas l'OPFS synchrone dans un Worker : la coquille y publie `indisponible` et rien ne
 * s'y ouvre (`coquille-portabilite.spec.mjs`, même règle). Ces épreuves ne s'y jouent donc pas ;
 * l'ordre attaqué, lui, s'y joue — il ne demande aucun volume.
 */
async function ouvrirSur(page, { servi, app }) {
  test.skip(
    test.info().project.use.browserName === "webkit",
    "rien ne s'y ouvre : pas d'OPFS synchrone",
  );
  await page
    .context()
    .route("**/artifacts/application.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(servi) }),
    );
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await deverrouillerParPhrase(page);
  const recharge = page.waitForNavigation({ waitUntil: "commit", timeout: DELAI });
  await page.click("#verrouiller-le-coffre");
  await recharge;
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const fichier = await dossier.getFileHandle("application.manifest", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(texte);
    await flux.close();
  }, manifesteDuCoffre(app));
  await deverrouillerParPhrase(page);
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue ?? null, { timeout: DELAI })
    .not.toBeNull();
  return (await releve(page)).dephasage;
}

/**
 * Ce que l'OPFS porte du volume `application` : chaque fichier (nom, taille) et le texte de son
 * manifeste. Un refus de déphasage n'écrit AUCUN octet du volume (revue de sécurité de la PR #249,
 * constat 6) : cet état doit être le même avant et après le démarrage refusé, et le manifeste celui qui
 * a été posé.
 */
async function etatDuVolumeApplicatif(page) {
  return page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes");
    const fichiers = [];
    for await (const [nom, poignee] of dossier.entries()) {
      if (!nom.startsWith("application") || poignee.kind !== "file") continue;
      const fichier = await poignee.getFile();
      fichiers.push({
        nom,
        taille: fichier.size,
        texte: nom.endsWith(".manifest") ? await fichier.text() : null,
      });
    }
    return fichiers.sort((a, b) => a.nom.localeCompare(b.nom));
  });
}

test("une version plus récente est PROPOSÉE à l'accueil, avant tout boot ; « Plus tard » laisse l'accueil", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const constat = await ouvrirSur(page, {
    servi: descripteur(),
    app: { id: "reference-essai", version: "1.0.0", schema: M },
  });
  expect(constat).toMatchObject({ issue: "mettre-a-jour", migration: true, plusTard: true });
  await expect(page.locator("#mise-a-jour")).toBeVisible();
  await expect(page.locator("#mise-a-jour-titre")).toHaveText("Mettre à jour l'application");
  await expect(page.locator("#mise-a-jour-texte")).toContainText("1.1.0");
  await expect(page.locator("#mise-a-jour-texte")).toContainText("1.0.0");
  await expect(page.locator("#mise-a-jour-texte")).toContainText("faites une sauvegarde");
  await expect(page.locator("#sauvegarder-avant-mise-a-jour")).toBeVisible();
  await expect(page.locator("#mettre-a-jour-l-application")).toBeVisible();
  await expect(page.locator("#plus-tard")).toBeVisible();
  expect((await releve(page)).application, "rien n'a démarré").toBeNull();

  // La VERSION du coffre est dite à l'accueil, en une ligne (recette QA de la PR #249, Q3).
  await expect(page.locator("#version-de-l-application")).toHaveText(
    MESSAGES.versionDeLApplication("1.0.0"),
  );

  await page.click("#plus-tard");
  await expect(page.locator("#mise-a-jour")).toBeHidden();
  expect((await releve(page)).dephasage.reportee).toBe(true);
  await expect(page.locator("#demarrer-application")).toBeVisible();
});

test("sans le précédent servi, « Plus tard » n'est pas offert, et démarrer sans le geste est refusé", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const constat = await ouvrirSur(page, {
    servi: descripteur({ precedent: false }),
    app: { id: "reference-essai", version: "1.0.0", schema: M },
  });
  expect(constat).toMatchObject({ issue: "mettre-a-jour", plusTard: false });
  await expect(page.locator("#mise-a-jour")).toBeVisible();
  await expect(page.locator("#plus-tard")).toBeHidden();
  await expect(page.locator("#mise-a-jour-plus-tard-texte")).toContainText(
    "ne sert plus votre version actuelle",
  );
  const avant = await etatDuVolumeApplicatif(page);
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    `cycle:demarrage-refuse:${C.applicationNonServie}`,
    { timeout: DELAI },
  );
  expect((await releve(page)).application.bootMs, "aucun boot").toBeUndefined();
  expect(await etatDuVolumeApplicatif(page), "aucun octet du volume écrit").toEqual(avant);
});

test("REPRISE SEULE (recette QA de #249, Q1 et Q8) : son texte, son bouton, et « Démarrer » ne dit jamais « non servie »", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const app = {
    id: "reference-essai",
    version: "1.0.0",
    schema: M,
    migration: { version: "1.1.0", schema: N },
  };
  const constat = await ouvrirSur(page, { servi: descripteur(), app });
  expect(constat).toMatchObject({ issue: "mettre-a-jour", reprise: true, plusTard: false });
  await expect(page.locator("#mise-a-jour-texte")).toHaveText(MESSAGES.miseAJourAReprendre);
  // La zone de l'application nomme le SEUL bouton qui la démarrera (contre-recette de #249, 2).
  await expect(page.locator("#cycle-description")).toHaveText(
    MESSAGES.applicationEnAttenteDeLaReprise,
  );
  await expect(page.locator("#mettre-a-jour-l-application")).toHaveText("Reprendre la mise à jour");
  await expect(page.locator("#plus-tard")).toBeHidden();
  await expect(page.locator("#mise-a-jour-plus-tard-texte")).toHaveText(
    MESSAGES.miseAJourSauvegardeAvantReprise("1.1.0"),
  );
  for (const faux of ["ne sert plus", "tel qu'il est aujourd'hui"]) {
    await expect(page.locator("#mise-a-jour")).not.toContainText(faux);
  }
  const avant = await etatDuVolumeApplicatif(page);
  // « Démarrer » n'est pas offert dans le parcours ; la vue complète l'expose, et il REDÉCIDE.
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    `cycle:demarrage-refuse:${C.miseAJourAReprendre}`,
    { timeout: DELAI },
  );
  await expect(page.locator("#parcours-refus")).toContainText("reprenez la mise à jour");
  expect((await releve(page)).application.bootMs, "aucun boot").toBeUndefined();
  expect(await etatDuVolumeApplicatif(page), "aucun octet du volume écrit").toEqual(avant);
});

test("CONTRE-RECETTE 1 : un changement de phase s'affiche en moins de trois secondes", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const app = { id: "reference-essai", version: "1.0.0", schema: M };
  await ouvrirSur(page, { servi: descripteur(), app });
  // Le démarrage d'une mise à jour, SIMULÉ : aucune machine virtuelle ne tourne ici. Le relevé que
  // la page lit porte le chemin et la phase ; la ligne du cycle ouvre la progression.
  const poser = (phase) =>
    page.evaluate((valeur) => {
      const noeud = document.querySelector("#coquille-rapport");
      const rapport = JSON.parse(noeud.textContent);
      rapport.miseAJourDemandee = true;
      rapport.mesures.battements.phase = valeur;
      noeud.textContent = JSON.stringify(rapport);
    }, phase);
  await poser("telechargement");
  await page.locator("#cycle-etat").evaluate((noeud) => {
    noeud.textContent = "cycle:demarrage-en-cours";
  });
  await expect(page.locator("#parcours-attente")).toContainText(MESSAGES.phaseTelechargement);
  await poser("donnees");
  const debut = Date.now();
  await expect(page.locator("#parcours-attente")).toContainText(MESSAGES.phaseDonnees, {
    timeout: 3_000,
  });
  expect(Date.now() - debut, "délai d'affichage d'une phase").toBeLessThan(3_000);
});

for (const [titre, app, servi, code, conduite] of [
  [
    "des données plus récentes que le code servi",
    { id: "reference-essai", version: "1.2.0", schema: "20261001000001" },
    descripteur(),
    C.applicationAnterieure,
    "version plus récente",
  ],
  [
    "le retour arrière de version, même à schéma égal",
    { id: "reference-essai", version: "1.2.0", schema: N },
    descripteur(),
    C.applicationAnterieure,
    "version plus récente",
  ],
  [
    "une mise à jour interrompue ne reprend pas avec une version égale à celle du coffre",
    {
      id: "reference-essai",
      version: "1.1.0",
      schema: M,
      migration: { version: "1.2.0", schema: "20261001000001" },
    },
    descripteur(),
    C.miseAJourInterrompue,
    "ne peut reprendre",
  ],
  [
    "le coffre d'une autre application",
    { id: "une-autre-application", version: "1.0.0", schema: M },
    descripteur(),
    C.applicationEtrangere,
    "une autre application",
  ],
]) {
  test(`REFUS avant tout boot : ${titre}`, async ({ page }) => {
    test.setTimeout(240_000);
    const constat = await ouvrirSur(page, { servi, app });
    expect(constat).toMatchObject({ issue: "refus", code });
    await expect(page.locator("#cycle-etat")).toHaveText(`cycle:application-refusee:${code}`);
    await expect(page.locator("#mise-a-jour")).toBeHidden();
    await expect(page.locator("#parcours-refus")).toContainText(conduite);
    await expect(page.locator("#parcours-refus")).toContainText("sauvegarde");
    // Aucun bouton absent n'est nommé par la zone de l'application (contre-recette de #249, 2).
    await expect(page.locator("#cycle-description")).toHaveText(
      MESSAGES.applicationEnAttenteSousUnRefus,
    );
    const avant = await etatDuVolumeApplicatif(page);
    expect(
      avant.map(({ nom }) => nom),
      "seul le manifeste posé existe",
    ).toEqual(["application.manifest"]);
    expect(avant[0].texte).toBe(manifesteDuCoffre(app));
    // Le démarrage REDÉCIDE : la page n'est pas crue, le refus revient, et rien ne boote.
    await page.click("#demarrer-application");
    await expect(page.locator("#cycle-etat")).toHaveText(`cycle:demarrage-refuse:${code}`, {
      timeout: DELAI,
    });
    expect((await releve(page)).application.bootMs, "aucun boot").toBeUndefined();
    expect(await etatDuVolumeApplicatif(page), "aucun octet du volume écrit").toEqual(avant);
  });
}

test("ORDRE ATTAQUÉ : « Mettre à jour » cliqué avant le déverrouillage est refusé par le Worker", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.context().route("**/artifacts/application.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(descripteur()),
    }),
  );
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  // Le bloc est caché : le bouton est atteint AUTREMENT, comme un script de l'origine le ferait.
  await page.evaluate(() => document.querySelector("#mettre-a-jour-l-application").click());
  await expect(page.locator("#cycle-etat")).toHaveText(
    `cycle:demarrage-refuse:${C.etapeHorsOrdre}`,
    { timeout: DELAI },
  );
  expect([ETATS_DU_VOLUME.verrouille, ...etatsSansVolume(page)]).toContain(
    (await releve(page)).etat,
  );
});
