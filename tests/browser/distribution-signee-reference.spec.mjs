// Régression #347 : création et réouverture réelles, Worker/OPFS/Sigstore de produit.
// Les octets de publication v1.1.0 sont servis tels quels ; aucune crypto n'est remplacée.
// Le coffre est déverrouillé et la distribution admise, sans installer/booter la VM Rails.
import { readFile } from "node:fs/promises";
import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";

const PHRASE = "une phrase de regression pour retrouver le coffre de reference";
const DELAI = 60_000;
const PREFIXE = `/distributions/github.com/${IDENTITE_REFERENCE.depot}/`;
const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());

// Le déverrouillage réécrit le secteur témoin avec un nonce neuf. Seuls l'épinglage et
// l'enveloppe doivent rester identiques à l'octet ; les données sont relues et authentifiées.
async function empreintesDuCoffre(page) {
  return page.evaluate(async () => {
    const resultat = {};
    const racine = await navigator.storage.getDirectory();
    for (const [dossier, nom] of [
      ["vault-artefacts", "epinglage.scelle"],
      ["vault-volumes", "coquille.cles"],
    ]) {
      const handle = await (await racine.getDirectoryHandle(dossier)).getFileHandle(nom);
      const octets = await (await handle.getFile()).arrayBuffer();
      const empreinte = new Uint8Array(await crypto.subtle.digest("SHA-256", octets));
      resultat[`${dossier}/${nom}`] = {
        taille: octets.byteLength,
        sha256: Array.from(empreinte, (v) => v.toString(16).padStart(2, "0")).join(""),
      };
    }
    return resultat;
  });
}

// Une donnée témoin dans un volume OPFS chiffré sous la DEK réelle du coffre.
// La sonde s'exécute DANS le Worker de confiance : aucune clé ne sort vers la page.
async function donneesDuCoffre(page, creer = false) {
  const worker = page.workers().find((w) => new URL(w.url()).pathname === "/runtime-worker.mjs");
  return worker.evaluate(async (creer) => {
    const { cleDeVolume } = await import("/runtime-worker-deverrouillage.mjs");
    const { openOpfsVolume } = await import("/src/vm/opfs-block-backend.mjs");
    const cle = await cleDeVolume();
    let volume;
    try {
      volume = await openOpfsVolume({ name: "preuve-reouverture", size: 16384, cle });
      if (creer) {
        const donnees = new Uint8Array(512);
        donnees.set(new TextEncoder().encode("donnée conservée après fermeture #347"));
        await volume.write(512, donnees);
        await volume.flush();
      }
      return Array.from(await volume.read(512, 512));
    } finally {
      await volume?.close();
      cle.fill(0);
    }
  }, creer);
}

test("référence signée v1.1.0 : fermer la page puis rouvrir l'adresse nue conserve le coffre", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  const lire = (nom) => readFile(new URL(`../fixtures/sigstore/${nom}`, import.meta.url));
  const descripteur = await lire("reference-1.1.0.application.json");
  const bundle = await lire("reference-1.1.0.sigstore.json");
  const requetes = [];
  await context.route("**/artifacts/**", (route) => {
    requetes.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404, body: "" });
  });
  await context.route("**/distributions/**", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    requetes.push(chemin);
    if (chemin === `${PREFIXE}latest.json`) {
      return route.fulfill({ json: { tag: "v1.1.0" } });
    }
    const corps =
      chemin === `${PREFIXE}application.json`
        ? descripteur
        : chemin === `${PREFIXE}application.json.sigstore.json`
          ? bundle
          : null;
    return corps === null
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "application/json", body: corps });
  });

  await page.goto(`${SHELL_ORIGIN}/#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`);
  const editeur = page.locator("#editeur-verifie");
  await expect(editeur).toBeVisible({ timeout: DELAI });
  await expect(editeur).toContainText(IDENTITE_REFERENCE.depot);
  await expect(editeur).toContainText(`dépôt n° ${IDENTITE_REFERENCE.idDepot}`);
  await expect(editeur).toContainText(IDENTITE_REFERENCE.workflow);
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  const distributionAttendue = {
    issue: "installer",
    servie: { id: "railsbox-vault-reference", version: "1.1.0" },
  };
  await expect
    .poll(async () => (await releve(page)).dephasage, { timeout: DELAI })
    .toMatchObject(distributionAttendue);
  expect((await releve(page)).etat).toBe(ETATS_DU_VOLUME.ouvert);
  const donneesAvant = await donneesDuCoffre(page, true);
  expect(new TextDecoder().decode(Uint8Array.from(donneesAvant))).toContain(
    "donnée conservée après fermeture #347",
  );
  const avant = await empreintesDuCoffre(page);
  expect(avant["vault-artefacts/epinglage.scelle"].taille).toBeGreaterThan(52);
  expect(avant["vault-volumes/coquille.cles"].taille).toBeGreaterThan(0);

  await page.close();
  requetes.length = 0;
  const reouverte = await context.newPage();
  await reouverte.goto(`${SHELL_ORIGIN}/`);
  expect(new URL(reouverte.url()).hash).toBe("");
  await reouverte.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await reouverte.getByRole("button", { name: "Ouvrir mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(reouverte)).dephasage, { timeout: DELAI })
    .toMatchObject(distributionAttendue);
  expect((await releve(reouverte)).etat).toBe(ETATS_DU_VOLUME.ouvert);
  expect(requetes).toEqual([
    `${PREFIXE}latest.json`,
    `${PREFIXE}application.json`,
    `${PREFIXE}application.json.sigstore.json`,
  ]);
  expect(await donneesDuCoffre(reouverte)).toEqual(donneesAvant);
  expect(await empreintesDuCoffre(reouverte)).toEqual(avant);
  await reouverte.close();
});
