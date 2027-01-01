// Une version REFUSÉE n'empêche pas l'application installée de démarrer, avec le vrai Rails (#563,
// ADR 0059 § 3).
//
// Un coffre épinglé sur l'éditeur de la référence installe l'application par le relais des
// distributions, reçoit une note, puis se ferme. L'adresse propose ensuite une version non signée. Le
// scénario exige que :
//
//  1. l'application INSTALLÉE démarre à froid, et que Rails relise la note ;
//  2. le bandeau dise le refus, application démarrée comprise ;
//  3. AUCUN fichier ne soit demandé au relais, hors le pointeur, le descripteur et son bundle : ni ceux
//     de la version refusée, ni ceux de la version installée, qui viennent du magasin.
//
// Ce qui est REMPLACÉ : le relais, servi par interception depuis l'image de référence de ce dépôt, et le
// verdict cryptographique de la version INSTALLÉE — personne ne peut signer une image construite par la
// CI au nom de l'éditeur réel. La version refusée n'a pas de bundle : son refus est celui du produit. Les
// vrais bundles Sigstore et les autres refus sont joués, sans machine virtuelle, par
// `tests/browser/distribution-refusee-version-installee.spec.mjs`.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { E2E_ORIGIN_COQUILLE } from "../../playwright.e2e.config.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { artefactsV86Absents } from "../../tools/v86-paths.mjs";
import { cliquerDansRails } from "./clic-rails.mjs";
import { exigerLesPrealables, expect, test } from "./contexte-persistant.mjs";

const CHEMIN = new URL("../../artifacts/application.json", import.meta.url);
const PREFIXE = `/distributions/github.com/${IDENTITE_REFERENCE.depot}/`;
const JSON_DU_RELAIS = ["latest.json", "application.json", "application.json.sigstore.json"];
const PHRASE = "une phrase pour garder la version installee du coffre epingle";
const NOTE = "note écrite avant que la nouvelle version soit refusée";
const VERSION_PROPOSEE = "99.0.0";
const BUDGET_DEMARRAGE_MS = 600_000;
const BUDGET_PAGE_MS = 180_000;
const BUDGET_GESTE_MS = 120_000;

function raisonDIndisponibilite() {
  if (!existsSync(CHEMIN)) return "descripteur applicatif absent : « npm run image:build »";
  if (JSON.parse(readFileSync(CHEMIN, "utf8")).application?.id !== "railsbox-vault-reference") {
    return "l'origine ne sert pas l'application de référence : « npm run image:build »";
  }
  const manquants = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
  return manquants.length === 0 ? null : `artefacts v86 absents : « npm run vm:fetch »`;
}

const raison = raisonDIndisponibilite();

const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());
const pageServie = (page) =>
  page.frameLocator("#document-applicatif").frameLocator("#application-servie");

/** Le verdict de la version installée : signée par l'éditeur de la référence, sur ces octets exacts. */
const VERIFICATEUR = `
  export async function verifierBundleSigstore({ bundle: { sha256, tag } }) {
    const url = "https://github.com/${IDENTITE_REFERENCE.depot}";
    const uri = url + "/${IDENTITE_REFERENCE.workflow}@refs/tags/" + tag;
    return {
      ok: true,
      certificat: {
        emetteur: "${IDENTITE_REFERENCE.emetteur}", runner: "${IDENTITE_REFERENCE.runner}",
        urlDepot: url, idDepot: "${IDENTITE_REFERENCE.idDepot}", reference: "refs/tags/" + tag,
        san: uri, buildSignerUri: uri,
      },
      sujets: [{ nom: "application.json", digest: { sha256 } }],
    };
  }
`;

/** Le relais : les fichiers de l'image sous le préfixe du dépôt, et chaque demande notée. */
async function relais(context) {
  const image = JSON.parse(readFileSync(CHEMIN, "utf8"));
  delete image.precedent; // une seule version servie : rien à proposer d'autre que la refusée
  const cheminDeLImage = image.prefixeDesArtefacts;
  const installee = { ...image, prefixeDesArtefacts: PREFIXE };
  const octets = JSON.stringify(installee);
  const tag = `v${installee.application.version}`;
  const refusee = JSON.stringify({
    ...installee,
    application: { ...installee.application, version: VERSION_PROPOSEE },
    paquet: { ...installee.paquet, nom: "paquet-refuse.ext4.gz" },
  });
  const versions = {
    installee: {
      tag,
      descripteur: octets,
      bundle: JSON.stringify({ sha256: createHash("sha256").update(octets).digest("hex"), tag }),
    },
    refusee: { tag: `v${VERSION_PROPOSEE}`, descripteur: refusee, bundle: null },
  };
  const etat = { servie: versions.installee, demandes: [] };
  await context.route(/\/src\/coquille\/verificateur-sigstore\.mjs$/, (route) =>
    route.fulfill({ contentType: "text/javascript; charset=utf-8", body: VERIFICATEUR }),
  );
  await context.route("**/distributions/**", (route) => {
    const fichier = new URL(route.request().url()).pathname.slice(PREFIXE.length);
    etat.demandes.push(fichier);
    if (!JSON_DU_RELAIS.includes(fichier)) {
      return route.continue({ url: `${E2E_ORIGIN_COQUILLE}${cheminDeLImage}${fichier}` });
    }
    const corps = {
      "latest.json": JSON.stringify({ tag: etat.servie.tag }),
      "application.json": etat.servie.descripteur,
      "application.json.sigstore.json": etat.servie.bundle,
    }[fichier];
    return corps === null
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "application/json", body: corps });
  });
  return { etat, versions, version: installee.application.version };
}

/** Crée le coffre par le lien de l'éditeur, comme une personne, puis ferme la page. */
async function creerLeCoffreEpingle(context) {
  const page = await context.newPage();
  await page.goto(`${E2E_ORIGIN_COQUILLE}/#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`);
  await expect(page.locator("#editeur-verifie")).toBeVisible({ timeout: BUDGET_GESTE_MS });
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue, { timeout: BUDGET_GESTE_MS })
    .toBe("installer");
  await page.close();
}

/** Rouvre le coffre par la phrase, et rend la page avec son constat. */
async function rouvrir(context, erreurs) {
  const page = await context.newPage();
  page.on("pageerror", (erreur) => erreurs.push(erreur.message));
  await page.goto(`${E2E_ORIGIN_COQUILLE}/index.html?vue=complete`);
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", {
    timeout: 60_000,
  });
  await page.fill("#saisie-phrase", PHRASE);
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue ?? null, { timeout: BUDGET_GESTE_MS })
    .not.toBeNull();
  return page;
}

/** Démarre l'application, attend la page de Rails, et rend le compte rendu. */
async function demarrer(page) {
  await page.click("#demarrer-application");
  await expect(page.locator("#cycle-etat")).toHaveText(
    /^cycle:(application-demarree|demarrage-refuse)/,
    { timeout: BUDGET_DEMARRAGE_MS },
  );
  const { application } = await releve(page);
  expect(application.demarree, `refusé : ${application.code} — ${application.motif}`).toBe(true);
  await expect(pageServie(page).locator("body")).toHaveAttribute(
    "data-application-de-reference",
    "rendue",
    { timeout: BUDGET_PAGE_MS },
  );
  return application;
}

test("#563 : l'adresse sert une version non signée, l'application installée démarre et relit ses données", async ({
  context,
  chronologie,
}) => {
  exigerLesPrealables(raison, "version-refusee.spec.mjs");
  test.setTimeout(1_800_000);
  const erreurs = [];
  const { etat, versions, version } = await relais(context);

  // --- 1. Le coffre épinglé, l'installation par le relais, une note ---------------------------------
  await creerLeCoffreEpingle(context);
  chronologie.etape("coffre-epingle");
  let page = await rouvrir(context, erreurs);
  const premier = await demarrer(page);
  expect(premier.installation.installee).toBe(true);
  expect(premier.distributionRefusee).toBeNull();
  await pageServie(page).locator("#libelle").fill(NOTE);
  await cliquerDansRails(page, pageServie(page).locator("#enregistrer"), "POST", "/notes", {
    navigation: true,
  });
  await expect(pageServie(page).locator("#libelle-note")).toHaveText(NOTE, {
    timeout: BUDGET_GESTE_MS,
  });
  const identifiant = (await pageServie(page).locator("#identifiant-note").textContent()).trim();
  chronologie.etape("note-ecrite", { identifiant });
  await page.close();

  // --- 2. L'adresse sert une version NON SIGNÉE : l'application installée démarre --------------------
  etat.servie = versions.refusee;
  etat.demandes.length = 0;
  page = await rouvrir(context, erreurs);
  expect((await releve(page)).dephasage).toMatchObject({
    issue: "ouvrir",
    servie: { version },
    distributionRefusee: { code: C.distributionNonSignee, version },
  });
  const second = await demarrer(page);
  expect(second.installation.installee, "le disque applicatif n'est pas réinstallé").toBe(false);
  expect(second.instantaneUtilise, "un boot à FROID, pas une reprise").toBe(false);
  expect(second.distributionRefusee).toMatchObject({ code: C.distributionNonSignee, version });
  expect(second.horsConnexion, "l'adresse a répondu").toBeNull();
  chronologie.etape("version-installee-demarree", { bootMs: second.bootMs });

  // --- 3. Rails relit la note ; le bandeau reste ; rien de refusé n'a été demandé --------------------
  await expect(pageServie(page).locator(`[data-note="${identifiant}"]`)).toHaveText(NOTE, {
    timeout: BUDGET_GESTE_MS,
  });
  const bandeau = page.locator("#version-refusee");
  await expect(bandeau).toBeVisible();
  await expect(bandeau).toContainText("n'est pas signée par l'éditeur de ce coffre");
  await expect(bandeau).toContainText(`la version déjà installée : ${version}`);
  await expect(page.locator("main")).not.toContainText(/est à jour/);
  expect(etat.demandes.filter((fichier) => !JSON_DU_RELAIS.includes(fichier))).toEqual([]);
  expect(erreurs).toEqual([]);
});
