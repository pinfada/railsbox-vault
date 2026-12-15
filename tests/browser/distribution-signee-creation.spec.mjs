// Épinglage à la création depuis une distribution signée (#347, tranche 4 ; ADR 0059 §§ 2, 5, 6, 8).
//
// Mesuré dans un vrai navigateur Chromium contre le vrai Worker de confiance et le vrai OPFS :
//  1. un lien de distribution mal formé est effacé de l'URL et refusé sans requête réseau ni écho ;
//  2. un vrai bundle Sigstore d'un autre dépôt ou une redirection du relais fait refuser la création ;
//  3. une distribution signée valide affiche l'identité vérifiée (dépôt, n°, étiquette, workflow,
//     mention TOFU) sur l'écran de création (WCAG 2.2 AA, axe-core 0 violation, contraste ≥ 4,5:1),
//     efface le fragment de l'URL, scelle `epinglage.scelle` (magie `VLTEPN01`) dans l'OPFS et
//     retrouve la distribution du dépôt épinglé à la réouverture sans fragment ;
//  4. un coffre local sans lien de distribution conserve 100 % de sa rétrocompatibilité (bloc caché,
//     aucun `epinglage.scelle` écrit).

import AxeBuilder from "@axe-core/playwright";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { VOLUME_DIRECTORY, enveloppeSidecarName } from "../../src/vm/opfs-sync-access.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";
import { contraste } from "../apparence/outils-d-apparence.mjs";

const DELAI = 120_000;
const PHRASE = "une phrase de test assez longue pour la creation du coffre";
const DOSSIER_SIGSTORE = new URL("../fixtures/sigstore/", import.meta.url);

async function releve(page) {
  return JSON.parse(await page.locator("#coquille-rapport").textContent());
}

function descripteurRelais(depot, { version = "1.4.0", plancher = "1.2.0" } = {}) {
  return {
    descripteurVersion: 3,
    application: { id: "appli-tierce", version, schema: "20260101000002" },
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
    prefixeDesArtefacts: `/distributions/github.com/${depot}/`,
    plancher,
  };
}

async function lireEpinglageOpfs(page) {
  return page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    let dossier;
    try {
      dossier = await racine.getDirectoryHandle("vault-artefacts");
    } catch {
      return null;
    }
    try {
      const fichier = await (await dossier.getFileHandle("epinglage.scelle")).getFile();
      const octets = new Uint8Array(await fichier.arrayBuffer());
      return {
        taille: octets.byteLength,
        magie: new TextDecoder().decode(octets.subarray(0, 8)),
      };
    } catch {
      return null;
    }
  });
}

test("lien de distribution mal formé : fragment effacé, zéro requête relais, refus sans écho", async ({
  page,
}) => {
  const requetesRelais = [];
  await page.context().route("**/distributions/**", (route) => {
    requetesRelais.push(route.request().url());
    return route.fulfill({ status: 404, body: "" });
  });

  await page.goto(`${SHELL_ORIGIN}/index.html#ouvrir=github.com/acme/appli&piege=secret123`, {
    waitUntil: "commit",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });

  expect(new URL(page.url()).hash).toBe("");
  expect(requetesRelais).toEqual([]);
  await expect(page.locator("#editeur-verifie")).toBeHidden();
  await expect(page.locator("#proprietaire-indisponible")).toBeHidden();
  await expect(page.locator("#parcours-titre")).toHaveText(
    "Cette application n'est pas disponible",
  );
  await expect(page.locator("#parcours-commencer")).toBeHidden();
  await expect(page.locator("#parcours-refus")).toHaveText("");
  const textePage = await page.locator("body").textContent();
  expect(textePage).not.toContain("Une nouvelle version est proposée");
  expect(textePage).not.toContain("piege");
  expect(textePage).not.toContain("secret123");
});

test("dépôt sans distribution (404, privé, inexistant ou casse) : nomme l'application et ne propose pas d'en créer une autre", async ({
  page,
}) => {
  await page
    .context()
    .route("**/distributions/github.com/pinfada/sharemybag/**", (route) =>
      route.fulfill({ status: 404, body: "" }),
    );
  await page.goto(`${SHELL_ORIGIN}/index.html#ouvrir=github.com/pinfada/sharemybag`, {
    waitUntil: "commit",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await expect(page.locator("#parcours-titre")).toHaveText(
    "Cette application n'est pas disponible",
  );
  await expect(page.locator("#parcours-ce-qui-va-se-passer")).toContainText(
    "github.com/pinfada/sharemybag",
  );
  await expect(page.locator("#parcours-ce-qui-va-se-passer")).toContainText(
    "n'est pas disponible à cette adresse",
  );
  await expect(page.locator("#parcours-commencer")).toBeHidden();
  await expect(page.locator("#parcours-j-ai-une-sauvegarde")).toBeHidden();
  await expect(page.locator("#parcours-refus")).toHaveText("");
  await expect(page.locator("body")).not.toContainText("Une nouvelle version est proposée");
  const blocProprio = page.locator("#proprietaire-indisponible");
  await expect(blocProprio).toBeVisible();
  await expect(blocProprio).toContainText("Vous êtes le propriétaire de cette application ?");
  await expect(blocProprio).toContainText("dépôts privés ne peuvent pas encore");
  await expect(page.locator("#proprietaire-indisponible-workflow")).toHaveAttribute(
    "href",
    "https://github.com/pinfada/sharemybag/new/main?filename=.github/workflows/ouvrir-dans-un-coffre.yml",
  );
  await expect(page.locator("#proprietaire-indisponible-guide")).toHaveAttribute(
    "href",
    "https://github.com/pinfada/railsbox-vault/blob/main/docs/publier-son-application.md",
  );
  const axeIndispo = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    axeIndispo.violations,
    "aucune violation WCAG 2.2 AA sur application-indisponible",
  ).toEqual([]);
});

test("vrai bundle Sigstore d'un autre dépôt : vérifié dans le Worker, refusé, création bloquée", async ({
  page,
}) => {
  const bundleSemver = await readFile(
    new URL("semver-7.7.3.sigstore.json", DOSSIER_SIGSTORE),
    "utf8",
  );
  const descripteur = descripteurRelais("acme/appli", { version: "7.7.3", plancher: "7.7.0" });

  await page.context().route("**/distributions/github.com/acme/appli/**", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    if (chemin.endsWith("/application.json")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(descripteur),
      });
    }
    if (chemin.endsWith("/application.json.sigstore.json")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: bundleSemver,
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  // Vue normale : écran bloquant, nomme l'application, aucun bouton « Commencer ».
  await page.goto(`${SHELL_ORIGIN}/index.html#ouvrir=github.com/acme/appli&tag=v7.7.3`, {
    waitUntil: "commit",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.locator("#editeur-verifie")).toBeHidden();
  await expect(page.locator("#proprietaire-indisponible")).toBeVisible();
  await expect(page.locator("#proprietaire-indisponible-workflow")).toHaveAttribute(
    "href",
    "https://github.com/acme/appli/actions",
  );
  await expect(page.locator("#parcours-titre")).toHaveText(
    "Cette application n'est pas disponible",
  );
  await expect(page.locator("#parcours-ce-qui-va-se-passer")).toContainText(
    "github.com/acme/appli",
  );
  await expect(page.locator("#parcours-commencer")).toBeHidden();
  await expect(page.locator("#parcours-refus")).toHaveText("");

  // Défense en profondeur : même en contournant le parcours (`?vue=complete`), le Worker refuse.
  await page.goto(
    `${SHELL_ORIGIN}/index.html?vue=complete#ouvrir=github.com/acme/appli&tag=v7.7.3`,
    { waitUntil: "commit" },
  );
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.locator("#ouvrir-par-phrase").click();
  await expect
    .poll(async () => (await releve(page)).refusDeRequete?.[C.distributionNonSignee] ?? 0, {
      timeout: DELAI,
    })
    .toBeGreaterThanOrEqual(1);
  expect((await releve(page)).etat).not.toBe(ETATS_DU_VOLUME.ouvert);
  expect(await lireEpinglageOpfs(page)).toBeNull();
  const enveloppePresente = await page.evaluate(
    async ({ dossier, nom }) => {
      try {
        const racine = await navigator.storage.getDirectory();
        await (await racine.getDirectoryHandle(dossier)).getFileHandle(nom);
        return true;
      } catch (erreur) {
        if (erreur.name === "NotFoundError") return false;
        throw erreur;
      }
    },
    { dossier: VOLUME_DIRECTORY, nom: enveloppeSidecarName("coquille") },
  );
  expect(enveloppePresente).toBe(false);
});

test("distribution signée de conformité : éditeur affiché, épinglé et retrouvé à la réouverture", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const descripteur = descripteurRelais("acme/appli", { version: "1.4.0", plancher: "1.2.0" });
  const corpsDescripteur = JSON.stringify(descripteur);
  const empreinteDescripteur = createHash("sha256").update(corpsDescripteur).digest("hex");

  // Aucun bundle GitHub Actions réel signé par `.github/workflows/ouvrir-dans-un-coffre.yml`
  // n'existe encore (ADR 0059) : on injecte ici le résultat que le vérificateur rendrait pour
  // `acme/appli` (dépôt n° 789012, tag v1.4.0), tout en exerçant le reste de la chaîne réelle
  // (relais, parseur, identité stricte, plancher, UI, axe-core, création et scellement OPFS).
  await page.context().route("**/src/coquille/verificateur-sigstore.mjs", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript; charset=utf-8",
      body: `
        export async function verifierBundleSigstore() {
          const uri = "https://github.com/acme/appli/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.4.0";
          return Object.freeze({
            ok: true,
            certificat: Object.freeze({
              emetteur: "https://token.actions.githubusercontent.com",
              runner: "github-hosted",
              urlDepot: "https://github.com/acme/appli",
              idDepot: "789012",
              reference: "refs/tags/v1.4.0",
              san: uri,
              buildSignerUri: uri,
            }),
            sujets: [
              Object.freeze({
                nom: "application.json",
                digest: Object.freeze({ sha256: "${empreinteDescripteur}" }),
              }),
            ],
          });
        }
      `,
    }),
  );

  await page.context().route("**/distributions/github.com/acme/appli/**", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    if (chemin.endsWith("/latest.json")) {
      return route.fulfill({ json: { tag: "v1.4.0" } });
    }
    if (chemin.endsWith("/application.json")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: corpsDescripteur,
      });
    }
    if (chemin.endsWith("/application.json.sigstore.json")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" }),
      });
    }
    return route.fulfill({ status: 404, body: "" });
  });

  await page.goto(`${SHELL_ORIGIN}/index.html#ouvrir=github.com/acme/appli&tag=v1.4.0`, {
    waitUntil: "commit",
  });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  expect(new URL(page.url()).hash).toBe("");

  const bloc = page.locator("#editeur-verifie");
  await expect(bloc).toBeVisible();
  await expect(bloc).toContainText("Éditeur vérifié");
  await expect(bloc).toContainText("github.com/acme/appli");
  await expect(bloc).toContainText("dépôt n° 789012");
  await expect(bloc).toContainText("v1.4.0");
  await expect(bloc).toContainText(".github/workflows/ouvrir-dans-un-coffre.yml");
  await expect(bloc).toContainText(SHELL_ORIGIN);

  // Accessibilité WCAG 2.2 AA (axe-core) + contrastes réels du bloc `#editeur-verifie`.
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations, "aucune violation WCAG 2.2 AA").toEqual([]);

  const couleurs = await bloc.evaluate((el) => {
    const fond = getComputedStyle(el).backgroundColor;
    return {
      fond,
      titre: getComputedStyle(el.querySelector("#editeur-verifie-titre")).color,
      identite: getComputedStyle(el.querySelector("#editeur-verifie-identite")).color,
      epinglage: getComputedStyle(el.querySelector("#editeur-verifie-epinglage")).color,
    };
  });
  expect(contraste(couleurs.titre, couleurs.fond)).toBeGreaterThanOrEqual(4.5);
  expect(contraste(couleurs.identite, couleurs.fond)).toBeGreaterThanOrEqual(4.5);
  expect(contraste(couleurs.epinglage, couleurs.fond)).toBeGreaterThanOrEqual(4.5);

  // Passage à l'écran 2 (« Choisir comment l'ouvrir ») : l'identité reste affichée.
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await expect(bloc).toBeVisible();

  // Création effective du coffre : `epinglage.scelle` est scellé dans le vrai OPFS.
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(page)).etat, { timeout: DELAI })
    .toBe(ETATS_DU_VOLUME.ouvert);

  const epinglage = await lireEpinglageOpfs(page);
  expect(epinglage).not.toBeNull();
  expect(epinglage.magie).toBe("VLTEPN01");
  expect(epinglage.taille).toBeGreaterThan(52);

  // Le nouveau Worker n'a plus le fragment. Seul l'épinglage peut lui indiquer le relais.
  await page.reload({ waitUntil: "commit" });
  expect(new URL(page.url()).hash).toBe("");
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Ouvrir mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(page)).dephasage, { timeout: DELAI })
    .toMatchObject({ issue: "installer", servie: { id: "appli-tierce", version: "1.4.0" } });
  expect((await releve(page)).etat).toBe(ETATS_DU_VOLUME.ouvert);
  expect(await lireEpinglageOpfs(page)).toEqual(epinglage);
});

test("rétrocompatibilité : sans lien de distribution, `#editeur-verifie` reste caché et aucun `epinglage.scelle` n'est écrit", async ({
  page,
}) => {
  await page.goto(`${SHELL_ORIGIN}/index.html`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await expect(page.locator("#editeur-verifie")).toBeHidden();
  await expect(page.locator("#proprietaire-indisponible")).toBeHidden();
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(page)).etat, { timeout: DELAI })
    .toBe(ETATS_DU_VOLUME.ouvert);
  expect(await lireEpinglageOpfs(page)).toBeNull();
});
