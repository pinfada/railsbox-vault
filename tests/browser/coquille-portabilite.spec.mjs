// SAUVEGARDER, RESTAURER, RÉVOQUER depuis la coquille RÉELLE (#207, ADR 0039).
//
// Ce que cette suite mesure, dans un vrai navigateur et sous la CSP servie : le `File` de l'archive
// franchit le canal privilégié et devient un TÉLÉCHARGEMENT ; il se restaure sur une AUTRE origine
// (`127.0.0.1` → `localhost`, deux OPFS distincts) et le coffre s'y ouvre par le CODE ; une archive
// altérée et une archive tronquée sont refusées sous leur code ; après une révocation d'urgence, la
// phrase n'ouvre plus et le code ouvre ; un coffre créé par la coquille d'AVANT est refusé dès
// l'inventaire.
//
// **Aucune machine virtuelle.** Le disque applicatif est un petit disque servi par une route : la
// coquille l'INSTALLE — volume, datation, manifeste — puis le boot échoue faute de noyau, ce qui
// laisse exactement un coffre avec une application installée. Que Rails RELISE une mutation après
// restauration est prouvé par `tests/e2e/portabilite-coquille.spec.mjs`, sur l'image de référence.
//
// **WebKit** n'offre pas l'OPFS synchrone dans un Worker : la coquille y publie `indisponible`, et le
// geste qui touche un volume rend son refus typé. La limite est EXIGÉE, pas sautée.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import {
  motifDeRefusDeCapacite,
  etatsSansVolume,
  moteurDe,
} from "../support/refus-de-capacite.mjs";

import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { CODES_REFUS_COQUILLE } from "../../src/coquille/refus-de-coquille.mjs";
import { SHELL_ORIGIN, SHELL_PORT } from "../../src/spike/origin-topology.mjs";
import { ARCHIVE_ERROR_CODES } from "../../src/vm/archive-errors.mjs";
import { ENVELOPPE_ERROR_CODES } from "../../src/vm/enveloppe/enveloppe-errors.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";

/** L'AUTRE origine de confiance : le même serveur, un autre nom, donc un autre OPFS. */
const AUTRE_ORIGINE = `http://localhost:${SHELL_PORT}`;
const PHRASE = "une phrase de portabilité assez longue pour la calibration";
const DELAI = 120_000;
const OCTETS_DU_DISQUE = 16 * 512;

/** La GRAINE servie par ces épreuves, et son empreinte : le versement la confronte (ADR 0041). */
const GRAINE = Buffer.alloc(OCTETS_DU_DISQUE, 0x42);
const EMPREINTE_DE_LA_GRAINE = createHash("sha256").update(GRAINE).digest("hex");

const DESCRIPTEUR = {
  descripteurVersion: 3,
  application: { id: "portabilite-test", version: "1.0.0", schema: "20260101000002" },
  runtime: { version: "0.1.0" },
  // Les DEUX morceaux du disque système : ces épreuves ne bootent aucune VM, mais le descripteur
  // v2 les exige, et la garde de forme les contrôle (ADR 0041).
  rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
  paquet: { nom: "p.ext4", octets: 4096, sha256: "b".repeat(64) },
  graine: {
    nom: "graine-de-portabilite.ext4",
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
  prefixeDesArtefacts: "/artifacts/portabilite-test/",
};

/** Sert le descripteur et le disque, sur toutes les origines du contexte. */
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

/**
 * WebKit éphémère SEUL (le moteur de la fixture, jamais ce que la page affiche) : l'état DIT la
 * limite, et le geste de sauvegarde rend son refus typé. Sous Chromium et Firefox, rend `false` et
 * le scénario COMPLET est exigé : un volume qui n'y serait pas atteignable fait échouer l'épreuve.
 */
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

async function ouvrirParLaPhrase(page, phrase = PHRASE) {
  await page.fill("#saisie-phrase", phrase);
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

/** INSTALLE l'application : le versement aboutit, le boot échoue faute de noyau. */
async function installerLApplication(page) {
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).not.toHaveText(/au-repos|demarrage-en-cours/, {
    timeout: DELAI,
  });
}

/** SAUVEGARDE, et rend le chemin du fichier téléchargé avec ce que le relevé en dit. */
async function sauvegarder(page) {
  const telechargement = page.waitForEvent("download", { timeout: DELAI });
  await page.click("#sauvegarder-le-coffre");
  const fichier = await telechargement;
  await expect(page.locator("#portabilite-etat")).toContainText("portabilite:sauvegarde-prete", {
    timeout: DELAI,
  });
  return { chemin: await fichier.path(), rapport: (await releve(page)).portabilite.sauvegarde };
}

/** Un coffre ouvert par la phrase, avec sa feuille, son application installée, et sa sauvegarde. */
async function coffreSauvegarde(page) {
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille = await creerLaFeuille(page);
  await installerLApplication(page);
  // La sauvegarde exige un code VÉRIFIÉ (#609) : le coffre se rouvre par lui avant.
  await ouvrirLaCoquille(page);
  await ouvrirParLeCode(page, feuille);
  await expect(page.locator("#revoquer-en-urgence")).toBeVisible({ timeout: DELAI });
  return { feuille, ...(await sauvegarder(page)) };
}

/** Les fichiers de `vault-volumes` dans l'OPFS de cette origine : un résidu s'y verrait. */
async function fichiersDeLOpfs(page) {
  return page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes");
    const noms = [];
    for await (const [nom] of dossier.entries()) noms.push(nom);
    return noms.sort();
  });
}

async function restaurer(page, fichier) {
  await page.setInputFiles("#archive-a-restaurer", fichier);
  await page.click("#restaurer-le-coffre");
  await expect(page.locator("#portabilite-etat")).not.toHaveText(/restauration-en-cours|au-repos/, {
    timeout: DELAI,
  });
}

test.beforeEach(async ({ context }) => {
  await servirLApplication(context);
});

test("SAUVEGARDER puis RESTAURER sur une AUTRE origine, et ouvrir par le CODE", async ({
  context,
  page,
}, info) => {
  test.setTimeout(300_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { feuille, chemin, rapport } = await coffreSauvegarde(page);
  expect(rapport.recuperationEmportee).toBe(true);
  expect(rapport.coherence.kind).toBe("handle-exclusif");
  expect((await readFile(chemin)).byteLength).toBe(rapport.taille);
  // Aucune copie ne survit au geste : le téléchargement ne dépend pas d'un fichier de l'OPFS
  // (revue de la PR #208, constat 4).
  expect(await fichiersDeLOpfs(page)).not.toContain("coquille-sauvegarde");

  const ailleurs = await context.newPage();
  await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
  expect((await releve(ailleurs)).etat).toBe(ETATS_DU_VOLUME.verrouille);
  await restaurer(ailleurs, chemin);
  await expect(ailleurs.locator("#portabilite-etat")).toContainText("portabilite:restauree");
  const restauration = (await releve(ailleurs)).portabilite.restauration;
  await info.attach(`portabilite-${info.project.name}.json`, {
    body: JSON.stringify({ sauvegarde: rapport, restauration }, null, 2),
    contentType: "application/json",
  });
  expect(restauration.empreinte).toBe(rapport.empreinte);
  expect(restauration.empreinteRelue).toBe(rapport.empreinte);
  expect(restauration.reparee).toBe(false);
  expect(restauration.volumeCoquille).toBe("a-naitre");

  // L'inventaire a été redemandé : le coffre restauré s'ouvre par le code, et par rien d'autre.
  await expect(ailleurs.locator("#deverrouillage-moyens")).toContainText("code de récupération");
  await ouvrirParLeCode(ailleurs, feuille);
  await attendreLEtat(ailleurs, ETATS_DU_VOLUME.ouvert);

  // Et on ne restaure jamais par-dessus : la même archive, sur ce coffre maintenant présent.
  await restaurer(ailleurs, chemin);
  await expect(ailleurs.locator("#portabilite-refus")).toContainText(
    CODES_REFUS_COQUILLE.emplacementOccupe,
  );
});

test("une archive ALTÉRÉE et une archive TRONQUÉE sont refusées, chacune sous son code", async ({
  context,
  page,
}, info) => {
  test.setTimeout(300_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { chemin } = await coffreSauvegarde(page);
  const octets = await readFile(chemin);
  const debutDuContenu = 12 + octets.readUInt32BE(8);
  const alteree = Buffer.from(octets);
  alteree[debutDuContenu + 700] ^= 0x01;
  const tronquee = octets.subarray(0, octets.byteLength - 512);

  for (const [nom, contenu, code] of [
    ["alteree", alteree, ARCHIVE_ERROR_CODES.digestMismatch],
    ["tronquee", tronquee, ARCHIVE_ERROR_CODES.truncated],
  ]) {
    const fichier = info.outputPath(`${nom}.rbvault`);
    await writeFile(fichier, contenu);
    const ailleurs = await context.newPage();
    await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
    await restaurer(ailleurs, fichier);
    await expect(ailleurs.locator("#portabilite-refus"), nom).toContainText(code);
    // Rien n'est né : l'inventaire dit toujours qu'aucun coffre n'existe ici.
    await ailleurs.reload();
    await expect(ailleurs.locator("#deverrouillage-moyens")).toContainText("Aucun coffre", {
      timeout: DELAI,
    });
    await ailleurs.close();
  }
});

test("après une RÉVOCATION d'urgence, la phrase est refusée et le code ouvre", async ({ page }) => {
  test.setTimeout(300_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  await ouvrirParLaPhrase(page);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  const feuille = await creerLaFeuille(page);

  // Rouvrir par le CODE : c'est lui que la révocation gardera.
  await page.reload();
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
  await ouvrirParLeCode(page, feuille);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
  // Deux temps (#265) : « Révoquer… » ouvre la confirmation, « Oui » envoie.
  await page.click("#revoquer-en-urgence");
  await page.click("#revocation-oui");
  await expect(page.locator("#portabilite-etat")).toContainText("portabilite:revoque:1-retires", {
    timeout: DELAI,
  });
  const bilan = (await releve(page)).portabilite.revocation;
  expect(bilan.retires).toEqual({ phrase: 1 });
  expect(bilan.restants).toEqual({ recuperation: 1 });
  expect(bilan.copieDeSauvegardeRetiree).toBe(false);

  await page.reload();
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#deverrouillage-refus")).toContainText(
    ENVELOPPE_ERROR_CODES.cleRefusee,
    { timeout: DELAI },
  );
  expect((await releve(page)).etat).toBe(ETATS_DU_VOLUME.verrouille);
  await ouvrirParLeCode(page, { ...feuille, version: String(bilan.versionEnveloppe) });
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
});

/** Rejoue, dans l'OPFS de la coquille, les fichiers qu'a laissés la coquille d'AVANT. */
async function poserLeCoffreAnterieur(page) {
  const { fichiers } = JSON.parse(
    await readFile(
      new URL("../fixtures/coffre-anterieur/coffre-anterieur.json", import.meta.url),
      "utf8",
    ),
  );
  await page.goto(new URL("/src/coquille/identites-du-coffre.mjs", SHELL_ORIGIN).toString());
  await page.evaluate(async (aPoser) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    for (const [nom, base64] of Object.entries(aPoser)) {
      const binaire = atob(base64);
      const octets = Uint8Array.from(binaire, (caractere) => caractere.charCodeAt(0));
      const handle = await dossier.getFileHandle(nom, { create: true });
      const ecrivain = await handle.createWritable();
      await ecrivain.write(octets);
      await ecrivain.close();
    }
  }, fichiers);
}

test("un coffre créé par la coquille d'AVANT est refusé dès l'inventaire, sans dériver", async ({
  page,
  browserName,
}) => {
  test.setTimeout(180_000);
  if (browserName === "webkit") {
    // Sous WebKit la coquille ne lit aucun volume : elle publie `indisponible`, et le refus ne peut
    // pas être rendu. La limite est exigée plutôt que sautée.
    await ouvrirLaCoquille(page);
    expect(etatsSansVolume(page)).toContain((await releve(page)).etat);
    return;
  }
  await poserLeCoffreAnterieur(page);
  await ouvrirLaCoquille(page);
  await expect(page.locator("#deverrouillage-refus")).toContainText(
    CODES_REFUS_COQUILLE.coffreAnterieur,
    { timeout: DELAI },
  );
  await expect(page.locator("#deverrouillage-refus")).toContainText("13/09/2026");

  // Le geste ne dérive rien : le refus est rendu tout de suite, et le coffre reste fermé.
  await ouvrirParLaPhrase(page, "une phrase de coffre antérieur, pour la fixture de #207");
  await expect(page.locator("#deverrouillage-refus")).toContainText(
    CODES_REFUS_COQUILLE.coffreAnterieur,
  );
  const rapport = await releve(page);
  expect(rapport.mesures.deverrouillageMs).toBeNull();
  expect(rapport.etat).toBe(ETATS_DU_VOLUME.verrouille);

  // Ni sauvegarde, ni restauration par-dessus.
  await page.setInputFiles("#archive-a-restaurer", {
    name: "x.rbvault",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(64),
  });
  await page.click("#restaurer-le-coffre");
  await expect(page.locator("#portabilite-refus")).toContainText(
    CODES_REFUS_COQUILLE.coffreAnterieur,
    { timeout: DELAI },
  );
});

async function ouvrirLeParcours(page, origine = SHELL_ORIGIN) {
  await page.goto(new URL("/index.html", origine).toString(), { waitUntil: "commit" });
  await expect(page.locator("#deverrouillage-moyens")).not.toBeEmpty({ timeout: DELAI });
}

async function retirerLesFichiersDEpreuve(page, noms) {
  await page.evaluate(async (aRetirer) => {
    const racine = await navigator.storage.getDirectory();
    const volumes = await racine.getDirectoryHandle("vault-volumes");
    for (const nom of aRetirer) await volumes.removeEntry(nom);
  }, noms);
}

async function empreintesDesFichiers(page) {
  return page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const volumes = await racine.getDirectoryHandle("vault-volumes");
    const empreintes = {};
    for await (const [nom, poignee] of volumes.entries()) {
      const fichier = await poignee.getFile();
      const octets = await fichier.arrayBuffer();
      empreintes[nom] = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", octets)));
    }
    return empreintes;
  });
}

test("#487 un coffre privé de son enveloppe est conservé et sa sauvegarde rouvre ailleurs", async ({
  page,
  context,
  browser,
}, info) => {
  test.setTimeout(180_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { chemin, feuille } = await coffreSauvegarde(page);

  // Deux onglets ont déjà appris les moyens du coffre quand le fichier des clés disparaît.
  await ouvrirLaCoquille(page);
  const autreOnglet = await context.newPage();
  await ouvrirLaCoquille(autreOnglet);
  for (const onglet of [page, autreOnglet]) {
    await expect(onglet.locator("#deverrouillage-moyens")).toContainText("code de récupération");
  }
  await retirerLesFichiersDEpreuve(page, ["coquille.cles"]);
  const avant = await empreintesDesFichiers(page);
  await Promise.all([ouvrirParLaPhrase(page), ouvrirParLeCode(autreOnglet, feuille)]);
  for (const onglet of [page, autreOnglet]) {
    await expect(onglet.locator("#deverrouillage-refus")).toContainText(
      CODES_REFUS_COQUILLE.enveloppeManquante,
      { timeout: DELAI },
    );
    await expect(onglet.locator("#deverrouillage-refus")).toContainText(
      "N'effacez pas les données de ce site.",
    );
    expect((await releve(onglet)).etat).toBe(ETATS_DU_VOLUME.verrouille);
  }
  expect(await empreintesDesFichiers(page), "Aucun fichier n'est ajouté ni modifié.").toEqual(
    avant,
  );

  // Même un geste de restauration explicite ne remplace pas le coffre de départ.
  await restaurer(page, chemin);
  await expect(page.locator("#portabilite-refus")).toContainText(
    CODES_REFUS_COQUILLE.enveloppeManquante,
  );
  await expect(page.locator("#portabilite-refus")).toContainText("J'ai déjà une sauvegarde");
  expect(await empreintesDesFichiers(page)).toEqual(avant);

  await ouvrirLeParcours(page);
  await expect(page.locator("#parcours-titre")).toHaveText("Ce coffre ne peut pas être ouvert ici");
  const conduite = page.locator("#parcours-refus");
  await expect(conduite).toContainText("Le fichier des clés de ce coffre manque.");
  await expect(conduite).toContainText("N'effacez pas les données de ce site.");
  await expect(conduite).toContainText("Sans sauvegarde, ce coffre ne peut plus être ouvert.");
  await expect(conduite).toContainText("Ce que vous avez écrit depuis n'y figure pas.");
  await expect(conduite).toContainText("J'ai déjà une sauvegarde");
  await expect(conduite).toContainText("créer un nouveau coffre dans un autre navigateur");
  await expect(page.locator("#parcours-suivante")).toBeEmpty();
  await expect(page.locator("#parcours-commencer")).toBeHidden();
  const capture = info.outputPath("enveloppe-manquante.png");
  await page.locator("#parcours").screenshot({ path: capture });
  await info.attach("enveloppe-manquante.png", { path: capture, contentType: "image/png" });

  // Comme indiqué à l'écran, la même adresse dans un autre profil de navigateur.
  const autreProfil = await browser.newContext();
  try {
    await servirLApplication(autreProfil);
    const ailleurs = await autreProfil.newPage();
    await ouvrirLeParcours(ailleurs, new URL(page.url()).origin);
    await ailleurs.getByRole("button", { name: "J'ai déjà une sauvegarde" }).click();
    await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
    await restaurer(ailleurs, chemin);
    await expect(ailleurs.locator("#parcours-titre")).toHaveText(
      "Récupérer votre coffre avec le code",
    );
    await ouvrirParLeCode(ailleurs, feuille);
    await attendreLEtat(ailleurs, ETATS_DU_VOLUME.ouvert);
    expect(await empreintesDesFichiers(page)).toEqual(avant);
  } finally {
    await autreProfil.close();
  }
});

test("#487 les restaurations coupées avant l'enveloppe ou avant le manifeste se reprennent sur place", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { chemin, feuille } = await coffreSauvegarde(page);

  const ailleurs = await context.newPage();
  await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
  await restaurer(ailleurs, chemin);
  await expect(ailleurs.locator("#portabilite-etat")).toContainText("portabilite:restauree");
  for (const interruption of [
    ["application.manifest", "coquille.cles"],
    ["application.manifest"],
  ]) {
    await retirerLesFichiersDEpreuve(ailleurs, interruption);
    await ouvrirLeParcours(ailleurs, AUTRE_ORIGINE);
    await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
    await restaurer(ailleurs, chemin);
    await expect(ailleurs.locator("#portabilite-etat")).toContainText("portabilite:restauree");
    expect((await releve(ailleurs)).portabilite.restauration.reparee).toBe(true);
  }
  await ouvrirParLeCode(ailleurs, feuille);
  await attendreLEtat(ailleurs, ETATS_DU_VOLUME.ouvert);
});

async function poserUnManifesteDEpreuve(page, taille) {
  await page.evaluate(async (octets) => {
    const racine = await navigator.storage.getDirectory();
    const volumes = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const manifeste = await volumes.getFileHandle("application.manifest", { create: true });
    const ecrivain = await manifeste.createWritable();
    await ecrivain.truncate(octets);
    await ecrivain.close();
  }, taille);
}

async function tailleDuFichierDEpreuve(page, nom) {
  return page.evaluate(async (nomDuFichier) => {
    const racine = await navigator.storage.getDirectory();
    const volumes = await racine.getDirectoryHandle("vault-volumes");
    const fichier = await volumes.getFileHandle(nomDuFichier);
    return (await fichier.getFile()).size;
  }, nom);
}

async function reprendreAvecLaBonneSauvegarde(page, chemin, feuille) {
  await ouvrirLeParcours(page, AUTRE_ORIGINE);
  const choisir = page.getByRole("button", { name: "J'ai déjà une sauvegarde" });
  const restauration = page
    .getByText("Restaurer une sauvegarde", { exact: true })
    .and(page.locator("#parcours-titre"));
  await expect(restauration.or(choisir)).toBeVisible();
  if (await choisir.isVisible()) await choisir.click();
  await restaurer(page, chemin);
  await expect(page.locator("#parcours-titre")).toHaveText("Récupérer votre coffre avec le code");
  await ouvrirParLeCode(page, feuille);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
}

/** Arrête le Worker entre deux opérations réelles, puis ferme son onglet. */
async function couperLaRestauration(context, chemin, phase) {
  const manifeste = phase === "publication du manifeste";
  const module = manifeste ? "public/portabilite-du-worker.mjs" : "src/vm/volume-import.mjs";
  const motif = manifeste ? "**/portabilite-du-worker.mjs" : `**/${module}`;
  const source = await readFile(new URL(`../../${module}`, import.meta.url), "utf8");
  const point = manifeste ? "      await flux.close();" : "  await target.commitRecoveryEnvelope(";
  const signal = `
    const signal = new BroadcastChannel("epreuve-coupure-restauration");
    signal.postMessage("coupure");
    signal.close();
    await new Promise(() => {});
  `;
  const restes = {
    "écriture des clés": `
    const { writeSidecarBytes } = await import("./opfs-volume-open.mjs");
    await writeSidecarBytes("coquille.cles", verdict.recovery.octets.subarray(0, 1));
  `,
    "clés vides recréées": `
    const { openOpfsSyncAccess } = await import("./opfs-sync-access.mjs");
    (await openOpfsSyncAccess("coquille.cles")).close();
  `,
  };
  const suspendu = source.replace(
    point,
    manifeste
      ? `if (nom === "application.manifest") { ${signal} }\n${point}`
      : `${restes[phase] ?? ""}${signal}\n${point}`,
  );
  expect(suspendu).not.toBe(source);
  const servir = (route) => route.fulfill({ contentType: "text/javascript", body: suspendu });
  await context.route(motif, servir);
  const ailleurs = await context.newPage();
  try {
    await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
    await ailleurs.evaluate(() => {
      const signal = new BroadcastChannel("epreuve-coupure-restauration");
      signal.onmessage = ({ data }) => {
        document.documentElement.dataset.coupure = data;
        signal.close();
      };
    });
    await ailleurs.setInputFiles("#archive-a-restaurer", chemin);
    await ailleurs.click("#restaurer-le-coffre");
    await expect(ailleurs.locator("html")).toHaveAttribute("data-coupure", "coupure", {
      timeout: DELAI,
    });
  } finally {
    await ailleurs.close();
    await context.unroute(motif, servir);
  }
}

async function restaurerApresUneCoupure(page, chemin, feuille) {
  await ouvrirLeParcours(page, AUTRE_ORIGINE);
  await expect(page.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
  await restaurer(page, chemin);
  await expect(page.locator("#parcours-titre")).toHaveText("Récupérer votre coffre avec le code");
  expect((await releve(page)).portabilite.restauration.reparee).toBe(true);
  await ouvrirParLeCode(page, feuille);
  await attendreLEtat(page, ETATS_DU_VOLUME.ouvert);
}

async function soumettreUneArchiveAbimee(page, chemin) {
  const buffer = await readFile(chemin);
  buffer[buffer.length - 1] ^= 1;
  await restaurer(page, { name: "abimee.rbvault", mimeType: "application/octet-stream", buffer });
  await expect(page.locator("#portabilite-refus")).toContainText(
    ARCHIVE_ERROR_CODES.recuperationAlteree,
  );
}

test("#584 une archive abîmée conserve les fichiers après une vraie coupure", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { chemin, feuille } = await coffreSauvegarde(page);
  await couperLaRestauration(context, chemin, "avant les clés");
  const ailleurs = await context.newPage();
  await ouvrirLeParcours(ailleurs, AUTRE_ORIGINE);
  await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
  const avant = await empreintesDesFichiers(ailleurs);
  expect(avant).toHaveProperty("application");
  const vidages = [];
  context.on("request", (requete) => {
    if (new URL(requete.url()).pathname === "/cadre/vider.txt") vidages.push(requete.url());
  });
  await soumettreUneArchiveAbimee(ailleurs, chemin);
  expect(vidages).toEqual([]);
  expect(await empreintesDesFichiers(ailleurs)).toEqual(avant);
  await restaurerApresUneCoupure(ailleurs, chemin, feuille);
});

for (const [ticket, phase, nom, taille] of [
  ["#587", "écriture des clés", "coquille.cles", 1],
  ["#587", "publication du manifeste", "application.manifest", 0],
  ["#659", "clés vides recréées", "coquille.cles", 0],
]) {
  test(`${ticket} une coupure pendant l'opération laisse la reprise possible (${phase})`, async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await ouvrirLaCoquille(page);
    if (await exigerLaLimiteDuMoteur(page)) return;
    const { chemin, feuille } = await coffreSauvegarde(page);
    await couperLaRestauration(context, chemin, phase);
    const ailleurs = await context.newPage();
    await ailleurs.goto(new URL("/index.html", AUTRE_ORIGINE).toString(), { waitUntil: "commit" });
    expect(await tailleDuFichierDEpreuve(ailleurs, nom)).toBe(taille);
    await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde", {
      timeout: DELAI,
    });
    const avant = await empreintesDesFichiers(ailleurs);
    await soumettreUneArchiveAbimee(ailleurs, chemin);
    expect(await empreintesDesFichiers(ailleurs)).toEqual(avant);
    await restaurerApresUneCoupure(ailleurs, chemin, feuille);
  });
}

for (const interruption of ["petit volume seul", "manifeste de restauration vide"]) {
  test(`#487 après une reprise refusée, la bonne sauvegarde rouvre le coffre (${interruption})`, async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await ouvrirLaCoquille(page);
    if (await exigerLaLimiteDuMoteur(page)) return;
    const { chemin, feuille } = await coffreSauvegarde(page);
    const alteree = await readFile(chemin);
    alteree[12 + alteree.readUInt32BE(8) + 700] ^= 0x01;
    const fichierAbime = {
      name: "sauvegarde-abimee.rbvault",
      mimeType: "application/octet-stream",
      buffer: alteree,
    };

    const ailleurs = await context.newPage();
    await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
    if (interruption === "petit volume seul") {
      await ouvrirParLaPhrase(ailleurs);
      await attendreLEtat(ailleurs, ETATS_DU_VOLUME.ouvert);
      await creerLaFeuille(ailleurs);
      await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
      await retirerLesFichiersDEpreuve(ailleurs, ["coquille.cles"]);
    } else {
      await restaurer(ailleurs, chemin);
      await expect(ailleurs.locator("#portabilite-etat")).toContainText("portabilite:restauree");
      await poserUnManifesteDEpreuve(ailleurs, 0);
    }
    await ouvrirLeParcours(ailleurs, AUTRE_ORIGINE);
    await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
    await restaurer(ailleurs, fichierAbime);
    await expect(ailleurs.locator("#portabilite-refus")).toContainText(
      ARCHIVE_ERROR_CODES.digestMismatch,
    );
    const residu =
      interruption === "petit volume seul" ? "coquille.migration" : "application.manifest";
    expect(await tailleDuFichierDEpreuve(ailleurs, residu)).toBe(0);
    await reprendreAvecLaBonneSauvegarde(ailleurs, chemin, feuille);
  });
}

test("#487 un manifeste au-delà du plafond reste présent et donne le refus typé", async ({
  page,
}) => {
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  await poserUnManifesteDEpreuve(page, 1024 * 1024 + 1);
  const avant = await empreintesDesFichiers(page);
  await ouvrirParLaPhrase(page);
  await expect(page.locator("#deverrouillage-refus")).toContainText(
    CODES_REFUS_COQUILLE.enveloppeManquante,
  );
  await ouvrirLeParcours(page);
  await expect(page.locator("#parcours-titre")).toHaveText("Ce coffre ne peut pas être ouvert ici");
  expect(await empreintesDesFichiers(page)).toEqual(avant);
});

test("#487 fermer l'onglet pendant la vérification laisse la bonne sauvegarde restaurable", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await ouvrirLaCoquille(page);
  if (await exigerLaLimiteDuMoteur(page)) return;
  const { chemin, feuille } = await coffreSauvegarde(page);

  let ailleurs = await context.newPage();
  await ouvrirLaCoquille(ailleurs, AUTRE_ORIGINE);
  await restaurer(ailleurs, chemin);
  await expect(ailleurs.locator("#portabilite-etat")).toContainText("portabilite:restauree");
  await poserUnManifesteDEpreuve(ailleurs, 0);

  // Le Worker s'arrête après la première lecture de la vérification, avant le verdict.
  const module = "**/src/vm/volume-import.mjs";
  const source = await readFile(new URL("../../src/vm/volume-import.mjs", import.meta.url), "utf8");
  const point = "const verdict = await verifierArchiveEtIdentite({\n    read,";
  const suspendu = source.replace(
    point,
    `const verdict = await verifierArchiveEtIdentite({
    read: async (...argumentsDeLecture) => {
      await read(...argumentsDeLecture);
      const signal = new BroadcastChannel("epreuve-487-verification");
      signal.postMessage("lecture");
      signal.close();
      await new Promise(() => {});
    },`,
  );
  expect(suspendu).not.toBe(source);
  const servir = (route) => route.fulfill({ contentType: "text/javascript", body: suspendu });
  await context.route(module, servir);
  await ouvrirLeParcours(ailleurs, AUTRE_ORIGINE);
  await expect(ailleurs.locator("#parcours-titre")).toHaveText("Restaurer une sauvegarde");
  await ailleurs.evaluate(() => {
    const signal = new BroadcastChannel("epreuve-487-verification");
    signal.onmessage = () => {
      document.documentElement.dataset.verification = "lecture";
      signal.close();
    };
  });
  await ailleurs.setInputFiles("#archive-a-restaurer", chemin);
  await ailleurs.click("#restaurer-le-coffre");
  await expect(ailleurs.locator("html")).toHaveAttribute("data-verification", "lecture");
  expect(await tailleDuFichierDEpreuve(ailleurs, "application.manifest")).toBe(0);
  await ailleurs.close();
  await context.unroute(module, servir);

  ailleurs = await context.newPage();
  await reprendreAvecLaBonneSauvegarde(ailleurs, chemin, feuille);
});
