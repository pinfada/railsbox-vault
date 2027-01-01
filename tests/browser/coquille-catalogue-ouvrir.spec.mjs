// Le catalogue d'applications sur l'origine du coffre : `#ouvrir=<id>` (#368).
//
// Mesuré dans un vrai navigateur contre le vrai Worker de confiance :
//  - `#ouvrir=<id>` charge `/artifacts/<id>/application.json` sur la même origine ;
//  - un descripteur dont `prefixeDesArtefacts` n'est pas exactement `/artifacts/<id>/` est refusé ;
//  - un coffre contenant A ouvert par `#ouvrir=B` rend `VAULT_COQUILLE_APPLICATION_ETRANGERE`,
//    indique comment ouvrir A (`#ouvrir=A`), et ne touche aucun octet du volume ;
//  - le fragment survit aux rechargements (verrouillage) et aux réécritures d'URL (`?etape=`), et
//    n'est jamais déplacé dans une query string ;
//  - un fragment invalide (`#ouvrir=../evil`) retombe sur `/artifacts/application.json`.

import { expect, test } from "../support/test.mjs";

import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";

const DELAI = 120_000;
const SCHEMA = "20260101000002";

async function releve(page) {
  return JSON.parse(await page.locator("#coquille-rapport").textContent());
}

function descripteurDe(id, { prefixe = `/artifacts/${id}/`, version = "1.0.0" } = {}) {
  return {
    descripteurVersion: 3,
    application: { id, version, schema: SCHEMA },
    runtime: { version: "0.1.0" },
    rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
    paquet: { nom: "p.ext4", octets: 4096, sha256: "b".repeat(64) },
    graine: { nom: "g.ext4", octets: 8192, sha256: "c".repeat(64), disqueOctets: 8192 },
    boot: {
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoireOctets: 33554432,
      kernel: "k",
      initrd: "i",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      empreintes: EMPREINTES_DU_BOOT_D_EPREUVE,
    },
    prefixeDesArtefacts: prefixe,
  };
}

function manifesteDuCoffre(app) {
  return new TextDecoder().decode(
    serializeManifest(
      createManifest({
        runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
        app,
        volumeSize: SECTOR_SIZE * 16,
        volume: { id: IDENTIFIANT_DU_COFFRE, algorithm: "aes-256-gcm" },
      }),
    ),
  );
}

async function poserManifeste(page, app) {
  await page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const fichier = await dossier.getFileHandle("application.manifest", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(texte);
    await flux.close();
  }, manifesteDuCoffre(app));
}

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

async function deverrouillerParPhrase(page) {
  await page.fill("#saisie-phrase", "une phrase de scenario assez longue pour la calibration");
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).etat, { timeout: DELAI })
    .toBe(ETATS_DU_VOLUME.ouvert);
}

test("coffre A ouvert par `#ouvrir=app-b` : refus « application étrangère », conduite `#ouvrir=app-a`, rien touché, fragment préservé au rechargement", async ({
  page,
}) => {
  test.skip(
    test.info().project.use.browserName === "webkit",
    "rien ne s'y ouvre : pas d'OPFS synchrone",
  );
  test.setTimeout(240_000);

  const requetesDescripteur = [];
  await page.context().route("**/artifacts/**/application.json", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    requetesDescripteur.push(chemin);
    if (chemin === "/artifacts/app-b/application.json") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(descripteurDe("app-b")),
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.context().route("**/artifacts/application.json", (route) => {
    requetesDescripteur.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404, body: "" });
  });

  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete#ouvrir=app-b`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await deverrouillerParPhrase(page);
  const recharge = page.waitForNavigation({ waitUntil: "commit", timeout: DELAI });
  await page.click("#verrouiller-le-coffre");
  await recharge;
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });

  const appA = { id: "app-a", version: "1.0.0", schema: SCHEMA };
  await poserManifeste(page, appA);
  const avant = await etatDuVolumeApplicatif(page);

  await deverrouillerParPhrase(page);
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue ?? null, { timeout: DELAI })
    .toBe("refus");

  const rapport = await releve(page);
  expect(requetesDescripteur).toContain("/artifacts/app-b/application.json");
  expect(requetesDescripteur).not.toContain("/artifacts/application.json");
  expect(rapport.dephasage).toMatchObject({
    issue: "refus",
    code: C.applicationEtrangere,
    coffre: { id: "app-a" },
    servie: { id: "app-b" },
  });
  await expect(page.locator("#parcours-refus")).toContainText("une autre application");
  await expect(page.locator("#parcours-refus")).toContainText("#ouvrir=app-a");

  // Un clic sur « Démarrer » redécide côté Worker : même refus, rien n'est installé ni écrit.
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    `cycle:demarrage-refuse:${C.applicationEtrangere}`,
    { timeout: DELAI },
  );
  expect((await releve(page)).application.bootMs).toBeUndefined();
  expect(await etatDuVolumeApplicatif(page)).toEqual(avant);

  // Le verrouillage recharge la coquille : le fragment `#ouvrir=app-b` survit et n'est jamais en query string.
  const rechargement = page.waitForNavigation({ waitUntil: "commit", timeout: DELAI });
  await page.click("#verrouiller-le-coffre");
  await rechargement;
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });

  const urlApres = new URL(page.url());
  expect(urlApres.hash).toBe("#ouvrir=app-b");
  expect(urlApres.searchParams.has("ouvrir")).toBe(false);
  expect(urlApres.search).not.toContain("ouvrir");
});

test("`#ouvrir=app-b` refuse un descripteur dont `prefixeDesArtefacts` pointe ailleurs, et un fragment invalide retombe sur `/artifacts/application.json`", async ({
  page,
}) => {
  test.skip(
    test.info().project.use.browserName === "webkit",
    "rien ne s'y ouvre : pas d'OPFS synchrone",
  );
  test.setTimeout(240_000);

  const demandes = [];
  await page.context().route("**/artifacts/**/application.json", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    demandes.push(chemin);
    if (chemin === "/artifacts/app-b/application.json") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(descripteurDe("app-b", { prefixe: "/artifacts/autre/" })),
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.context().route("**/artifacts/application.json", (route) => {
    demandes.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404, body: "" });
  });

  // 1. Préfixe hors catalogue refusé.
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete#ouvrir=app-b`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await deverrouillerParPhrase(page);
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toContainText("cycle:sans-application", {
    timeout: DELAI,
  });
  const rapportMauvaisPrefixe = await releve(page);
  expect(rapportMauvaisPrefixe.application.demarree).toBe(false);
  expect(rapportMauvaisPrefixe.application.motif).toMatch(/catalogue|préfixe/i);
  expect(demandes).toContain("/artifacts/app-b/application.json");

  // 2. Fragment avec remontée de chemin : ignoré, retombe sur `/artifacts/application.json`.
  // Le catalogue lit le fragment à l'initialisation. Charger un nouveau document même si seul le
  // fragment change depuis l'ouverture directe du coffre.
  await page.goto("about:blank");
  demandes.length = 0;
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete#ouvrir=../evil`, {
    waitUntil: "commit",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await deverrouillerParPhrase(page);
  await expect
    .poll(() => demandes.includes("/artifacts/application.json"), { timeout: DELAI })
    .toBe(true);
  expect(demandes.every((chemin) => chemin === "/artifacts/application.json")).toBe(true);
});
