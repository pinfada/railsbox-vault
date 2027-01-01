// Une version REFUSÉE n'empêche plus la version INSTALLÉE de démarrer (#563, ADR 0059 § 3).
//
// Le coffre est VRAI : créé par la phrase dans Chromium et Firefox, épinglé par la référence signée v1.1.0 (octets
// et bundle Sigstore réels), dans le vrai OPFS, avec le vrai Worker de confiance. Son descripteur scellé
// est rangé par le code de produit, dans ce Worker, sous la clé du coffre.
//
// Ce qui est REMPLACÉ, et seulement ceci :
//  - la machine virtuelle : `bootEtVerifier` note ce qu'on lui demande de démarrer. Aucune image n'est
//    construite ici ;
//  - le verdict cryptographique des trois bundles d'épreuve qu'aucun éditeur réel ne peut signer pour
//    nous (« une version 1.2.0 signée », « un autre éditeur », « une racine dépassée »). Tout autre bundle
//    passe par le vérificateur de produit, dont celui de la version installée.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import { SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";

const PHRASE = "une phrase pour le coffre dont la nouvelle version est refusee";
const DELAI = 60_000;
const PREFIXE = `/distributions/github.com/${IDENTITE_REFERENCE.depot}/`;
const SCHEMA_1_1 = "20260919000002";
const SCHEMA_1_0 = "20260101000002";
const VERSION_INSTALLEE = "1.1.0";
const VERSION_PROPOSEE = "1.2.0";
/** Ce qu'aucun texte ne doit promettre quand rien ne démarre. */
const PROMESSE = /continue de fonctionner|démarre avec la version|fonctionne avec la version/i;

const lireFixture = (nom) => readFile(new URL(`../fixtures/sigstore/${nom}`, import.meta.url));
const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());
const workerDeConfiance = (page) =>
  page.workers().find((w) => new URL(w.url()).pathname === "/runtime-worker.mjs");

/** La machine virtuelle d'épreuve : elle joue le crochet d'avant-boot, puis dit ce qu'elle a reçu. */
const MACHINE_D_EPREUVE = `
  globalThis.demarrages = [];
  export async function bootEtVerifier(options) {
    globalThis.demarrages.push({
      cmdline: options.cmdline,
      paquet: options.runtime.disqueSysteme.paquet.url,
      horsConnexion: options.runtime.horsConnexion === true,
      version: options.manifest.app.version,
    });
    await options.avantLeBoot({ reserveComplete: true });
    return {
      volume: options.volume, volumeBytes: 0, bootMilliseconds: 1, healthMilliseconds: 1,
      usedSnapshot: false, counts: { "flush-ack": 0 }, failures: [], schema: null,
      fermer: async () => null,
      requeteHttp: async () => ({ statut: 200, entetes: {}, corps: "" }),
    };
  }
`;

/** Le vérificateur de produit, sauf pour les bundles marqués « epreuve ». */
const VERIFICATEUR = `
  import { verifierBundleSigstore as reel } from "/src/coquille/verificateur-sigstore.mjs?produit";
  // Sous Firefox, un \`import()\` dynamique exécuté directement depuis \`worker.evaluate\` plante le
  // processus de contenu (SIGSEGV) faute de script référent dans le débogueur Juggler ; appelé depuis
  // ce module chargé par le Worker, le référent existe.
  globalThis.importerPourEpreuve = (chemin) => import(chemin);
  export async function verifierBundleSigstore(entree) {
    const { epreuve, sha256, tag, idDepot } = entree.bundle ?? {};
    if (epreuve === undefined) return reel(entree);
    if (epreuve === "racine") {
      return { ok: false, code: "${C.racineDeConfianceDepassee}", raison: "epreuve" };
    }
    const url = "https://github.com/${IDENTITE_REFERENCE.depot}";
    const uri = url + "/${IDENTITE_REFERENCE.workflow}@refs/tags/" + tag;
    return {
      ok: true,
      certificat: {
        emetteur: "${IDENTITE_REFERENCE.emetteur}", runner: "${IDENTITE_REFERENCE.runner}",
        urlDepot: url, idDepot, reference: "refs/tags/" + tag, san: uri, buildSignerUri: uri,
      },
      sujets: [{ nom: "application.json", digest: { sha256 } }],
    };
  }
`;

function manifesteDuCoffre(app) {
  return new TextDecoder().decode(
    serializeManifest(
      createManifest({
        runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
        app: { id: "railsbox-vault-reference", ...app },
        volumeSize: 536870912,
        volume: { id: IDENTIFIANT_DU_COFFRE, algorithm: "aes-256-gcm" },
      }),
    ),
  );
}

/** L'hébergeur : ce qu'il sert change en cours d'épreuve, et tout ce qu'on lui demande est noté. */
async function hebergeur(context) {
  const installee = {
    tag: `v${VERSION_INSTALLEE}`,
    descripteur: await lireFixture("reference-1.1.0.application.json"),
    bundle: await lireFixture("reference-1.1.0.sigstore.json"),
  };
  const nouvelle = JSON.parse(installee.descripteur.toString("utf8"));
  nouvelle.application = { ...nouvelle.application, version: VERSION_PROPOSEE };
  nouvelle.paquet = { ...nouvelle.paquet, nom: "paquet-refuse-1.2.0.ext4.gz" };
  const octets = JSON.stringify(nouvelle);
  const sha256 = createHash("sha256").update(octets).digest("hex");
  const proposee = (bundle) => ({
    tag: `v${VERSION_PROPOSEE}`,
    descripteur: octets,
    bundle: bundle === null ? null : JSON.stringify(bundle),
  });
  const signature = { sha256, tag: `v${VERSION_PROPOSEE}`, idDepot: IDENTITE_REFERENCE.idDepot };
  const etat = { servie: installee, requetes: [] };
  await context.route("**/artifacts/**", (route) => route.fulfill({ status: 404, body: "" }));
  await context.route("**/src/vm/boot-de-reference.mjs", (route) =>
    route.fulfill({ contentType: "text/javascript; charset=utf-8", body: MACHINE_D_EPREUVE }),
  );
  await context.route(/\/src\/coquille\/verificateur-sigstore\.mjs$/, (route) =>
    route.fulfill({ contentType: "text/javascript; charset=utf-8", body: VERIFICATEUR }),
  );
  await context.route("**/distributions/**", (route) => {
    const chemin = new URL(route.request().url()).pathname;
    etat.requetes.push(chemin);
    const { tag, descripteur, bundle } = etat.servie;
    const corps = {
      [`${PREFIXE}latest.json`]: JSON.stringify({ tag }),
      [`${PREFIXE}application.json`]: descripteur,
      [`${PREFIXE}application.json.sigstore.json`]: bundle,
    }[chemin];
    return corps === null || corps === undefined
      ? route.fulfill({ status: 404, body: "" })
      : route.fulfill({ contentType: "application/json", body: corps });
  });
  return {
    etat,
    versions: {
      installee,
      nonSignee: proposee(null),
      signee: proposee({ epreuve: "signee", ...signature }),
      autreEditeur: proposee({ epreuve: "signee", ...signature, idDepot: "999" }),
      racineDepassee: proposee({ epreuve: "racine" }),
    },
  };
}

/** Range, DANS le Worker de confiance, le descripteur scellé de la 1.1.0 et, au besoin, un plancher. */
async function rangerLaVersionInstallee(page, { installee, plancher = null }) {
  await workerDeConfiance(page).evaluate(
    async ({ octets, bundle, plancher }) => {
      const importer = globalThis.importerPourEpreuve;
      const { cleDeVolume } = await importer("/runtime-worker-deverrouillage.mjs");
      const { rangerLeDescripteur } = await importer("/src/coquille/hors-connexion.mjs");
      const { lireLEtatDEpinglage, rangerLEpinglage } = await importer(
        "/src/coquille/distribution-du-demarrage.mjs",
      );
      const { ouvrirLeMagasinOpfs } = await importer("/src/vm/magasin-opfs.mjs");
      const magasin = ouvrirLeMagasinOpfs();
      const signes = Uint8Array.from(octets);
      const range = await rangerLeDescripteur({
        magasin,
        cleDeVolume,
        descripteur: JSON.parse(new TextDecoder().decode(signes)),
        manifesteV86: {
          artifacts: ["libv86.mjs", "v86.wasm"].map((name) => ({
            name,
            bytes: 10,
            sha256: "8".repeat(64),
          })),
        },
        complet: true,
        distribution: { octets: signes, bundle },
        maintenant: () => Date.UTC(2026, 11, 12, 12),
      });
      if (range !== "range") throw new Error(`descripteur non rangé : ${range}`);
      if (plancher === null) return;
      const { epinglage } = await lireLEtatDEpinglage({ magasin, cleDeVolume });
      await rangerLEpinglage({ magasin, cleDeVolume, epinglage, plancherSigne: plancher });
    },
    {
      octets: Array.from(installee.descripteur),
      bundle: JSON.parse(installee.bundle.toString("utf8")),
      plancher,
    },
  );
}

const poserLeManifeste = (page, app) =>
  page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const fichier = await dossier.getFileHandle("application.manifest", { create: true });
    const flux = await fichier.createWritable();
    await flux.write(texte);
    await flux.close();
  }, manifesteDuCoffre(app));

/** Les octets que le coffre garde : le descripteur scellé, l'épinglage et le manifeste du volume. */
const etatGarde = (page) =>
  page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const lus = {};
    for (const [dossier, nom] of [
      ["vault-artefacts", "descripteur.scelle"],
      ["vault-artefacts", "epinglage.scelle"],
      ["vault-volumes", "application.manifest"],
    ]) {
      try {
        const poignee = await (await racine.getDirectoryHandle(dossier)).getFileHandle(nom);
        const octets = await (await poignee.getFile()).arrayBuffer();
        const empreinte = new Uint8Array(await crypto.subtle.digest("SHA-256", octets));
        lus[nom] = Array.from(empreinte, (v) => v.toString(16).padStart(2, "0")).join("");
      } catch {
        lus[nom] = null;
      }
    }
    return lus;
  });

/** Crée le coffre épinglé, y range la version installée, puis ferme la page. */
async function coffreInstalle(
  context,
  { app = { version: VERSION_INSTALLEE, schema: SCHEMA_1_1 }, plancher = null, apres } = {},
) {
  const origine = await hebergeur(context);
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`);
  await expect(page.locator("#editeur-verifie")).toBeVisible({ timeout: DELAI });
  await page.getByRole("button", { name: "Commencer", exact: true }).click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.getByRole("button", { name: "Créer mon coffre", exact: true }).click();
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue, { timeout: DELAI })
    .toBe("installer");
  await rangerLaVersionInstallee(page, { installee: origine.versions.installee, plancher });
  await poserLeManifeste(page, app);
  await apres?.(page);
  await page.close();
  return origine;
}

/** Rouvre le coffre par la phrase et attend le constat, avant tout démarrage. */
async function rouvrir(context) {
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`);
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue ?? null, { timeout: DELAI })
    .not.toBeNull();
  return page;
}

async function cliquerEtAttendre(page, bouton, ligne) {
  await page.click(bouton);
  // Le verdict, quel qu'il soit, puis sa comparaison : un refus inattendu échoue tout de suite.
  const etat = page.locator("#cycle-etat");
  await expect(etat).toHaveText(/^cycle:(application-demarree|demarrage-refuse)/, {
    timeout: DELAI,
  });
  expect(await etat.textContent()).toBe(ligne);
}

const demarrages = (page) => workerDeConfiance(page).evaluate(() => globalThis.demarrages ?? []);

/** Rien de la version refusée n'a été demandé au-delà de son descripteur et de son bundle. */
function exigerRienDeRefuseTelecharge(origine) {
  const admis = ["latest.json", "application.json", "application.json.sigstore.json"].map(
    (nom) => PREFIXE + nom,
  );
  expect(origine.etat.requetes.filter((chemin) => !admis.includes(chemin))).toEqual([]);
}

for (const { cas, version, code, dit } of [
  {
    cas: "version non signée",
    version: "nonSignee",
    code: C.distributionNonSignee,
    dit: "n'est pas signée par l'éditeur de ce coffre",
  },
  {
    cas: "autre éditeur",
    version: "autreEditeur",
    code: C.editeurInattendu,
    dit: "l'éditeur ou le numéro de version n'est pas celui attendu",
  },
  {
    cas: "racine de confiance dépassée",
    version: "racineDepassee",
    code: C.racineDeConfianceDepassee,
    dit: "ne peut pas vérifier",
  },
]) {
  test(`${cas} : la version installée démarre, et le bandeau dit le refus`, async ({ context }) => {
    const origine = await coffreInstalle(context);
    origine.etat.servie = origine.versions[version];
    origine.etat.requetes.length = 0;
    const page = await rouvrir(context);
    expect((await releve(page)).dephasage).toMatchObject({
      issue: "ouvrir",
      code: null,
      servie: { version: VERSION_INSTALLEE },
      horsConnexion: null,
      distributionRefusee: { code, version: VERSION_INSTALLEE },
    });
    const bandeau = page.locator("#version-refusee");
    await expect(bandeau).toBeVisible();
    await expect(bandeau).toContainText(dit);
    const avant = await etatGarde(page);

    await cliquerEtAttendre(page, "#demarrer-application", "cycle:application-demarree");
    expect(await demarrages(page)).toEqual([
      expect.objectContaining({ version: VERSION_INSTALLEE, horsConnexion: true }),
    ]);
    const { application } = await releve(page);
    expect(application.demarree).toBe(true);
    expect(application.distributionRefusee).toMatchObject({ code, version: VERSION_INSTALLEE });
    expect(
      application.horsConnexion,
      "l'adresse a répondu : rien ne parle de connexion",
    ).toBeNull();

    // Le bandeau reste, il ne promet rien de faux, et rien de refusé n'a laissé de trace.
    await expect(bandeau).toBeVisible();
    await expect(bandeau).toContainText(dit);
    await expect(bandeau).toContainText(VERSION_INSTALLEE);
    await expect(page.locator("main")).not.toContainText(/est à jour/);
    await expect(bandeau).not.toContainText(/à jour/);
    expect(await etatGarde(page), "descripteur scellé, plancher et volume inchangés").toEqual(
      avant,
    );
    exigerRienDeRefuseTelecharge(origine);
  });
}

for (const { cas, preparer } of [
  {
    cas: "descripteur scellé absent",
    preparer: {
      apres: (page) =>
        page.evaluate(async () => {
          const racine = await navigator.storage.getDirectory();
          await (
            await racine.getDirectoryHandle("vault-artefacts")
          ).removeEntry("descripteur.scelle");
        }),
    },
  },
  {
    cas: "descripteur scellé abîmé",
    preparer: {
      apres: (page) =>
        page.evaluate(async () => {
          const racine = await navigator.storage.getDirectory();
          const dossier = await racine.getDirectoryHandle("vault-artefacts");
          const poignee = await dossier.getFileHandle("descripteur.scelle");
          const octets = new Uint8Array(await (await poignee.getFile()).arrayBuffer());
          octets[Math.floor(octets.byteLength / 2)] ^= 0x01;
          const flux = await poignee.createWritable();
          await flux.write(octets);
          await flux.close();
        }),
    },
  },
  { cas: "version installée sous le plancher", preparer: { plancher: VERSION_PROPOSEE } },
]) {
  test(`${cas} : rien ne démarre, et le texte ne promet pas le contraire`, async ({ context }) => {
    const origine = await coffreInstalle(context, preparer);
    origine.etat.servie = origine.versions.nonSignee;
    origine.etat.requetes.length = 0;
    const page = await rouvrir(context);
    expect((await releve(page)).dephasage).toMatchObject({
      issue: "refus",
      code: C.distributionNonSignee,
      distributionRefusee: null,
    });
    await expect(page.locator("#version-refusee")).toBeHidden();
    const avant = await etatGarde(page);
    await cliquerEtAttendre(
      page,
      "#demarrer-application",
      `cycle:demarrage-refuse:${C.distributionNonSignee}`,
    );
    expect(await demarrages(page)).toEqual([]);
    const refus = page.locator("#parcours-refus");
    await expect(refus).toContainText("n'est pas signée par l'éditeur de ce coffre");
    await expect(refus).toContainText("ne peut pas démarrer");
    await expect(refus).not.toContainText(PROMESSE);
    expect(await etatGarde(page), "rien n'est écrit").toEqual(avant);
    exigerRienDeRefuseTelecharge(origine);
  });
}

test("mise à jour demandée, puis refusée : la version installée démarre, la nouvelle n'est pas prise", async ({
  context,
}) => {
  const origine = await coffreInstalle(context);
  origine.etat.servie = origine.versions.signee;
  const page = await rouvrir(context);
  await expect(page.locator("#mise-a-jour")).toBeVisible();
  await expect(page.locator("#version-refusee")).toBeHidden();
  const avant = await etatGarde(page);

  // L'hébergeur change de réponse entre la proposition et le clic.
  origine.etat.servie = origine.versions.nonSignee;
  origine.etat.requetes.length = 0;
  await cliquerEtAttendre(page, "#mettre-a-jour-l-application", "cycle:application-demarree");
  expect(await demarrages(page)).toEqual([
    expect.objectContaining({ version: VERSION_INSTALLEE, horsConnexion: true }),
  ]);
  const { application } = await releve(page);
  expect(application.miseAJour).toMatchObject({ geste: false, versionServie: VERSION_INSTALLEE });
  await expect(page.locator("#version-refusee")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/est à jour/);
  expect(await etatGarde(page)).toEqual(avant);
  exigerRienDeRefuseTelecharge(origine);
});

test("migration interrompue : la reprise se fait avec la version vérifiée, jamais avec la refusée", async ({
  context,
}) => {
  const origine = await coffreInstalle(context, {
    app: {
      version: "1.0.0",
      schema: SCHEMA_1_0,
      migration: { version: VERSION_INSTALLEE, schema: SCHEMA_1_1 },
    },
  });
  origine.etat.servie = origine.versions.nonSignee;
  origine.etat.requetes.length = 0;
  const page = await rouvrir(context);
  expect((await releve(page)).dephasage).toMatchObject({
    issue: "mettre-a-jour",
    reprise: true,
    servie: { version: VERSION_INSTALLEE },
    distributionRefusee: { code: C.distributionNonSignee },
  });
  const bandeau = page.locator("#version-refusee");
  await expect(bandeau).toBeVisible();
  await expect(bandeau, "elle ne démarre pas sans le geste").not.toContainText(PROMESSE);

  // Sans le geste, rien ne démarre : l'ancien code ne lit jamais des données à moitié migrées.
  await cliquerEtAttendre(
    page,
    "#demarrer-application",
    `cycle:demarrage-refuse:${C.miseAJourAReprendre}`,
  );
  expect(await demarrages(page)).toEqual([]);

  await cliquerEtAttendre(page, "#mettre-a-jour-l-application", "cycle:application-demarree");
  const [reprise] = await demarrages(page);
  expect(reprise).toMatchObject({ version: VERSION_INSTALLEE, horsConnexion: true });
  expect(reprise.cmdline).toContain("vault.migrer=1");
  await expect(bandeau).toBeVisible();
  await expect(page.locator("main"), "terminée, jamais « à jour »").not.toContainText(/est à jour/);
  exigerRienDeRefuseTelecharge(origine);
});

test("« Plus tard » sous une version refusée : un paquet précédent sous le plancher ne démarre pas", async ({
  context,
}) => {
  // Le descripteur RÉEL de la 1.1.0 porte son précédent, la 1.0.0 : celle du volume, retirée ici.
  const origine = await coffreInstalle(context, {
    app: { version: "1.0.0", schema: SCHEMA_1_0 },
    plancher: VERSION_INSTALLEE,
  });
  origine.etat.servie = origine.versions.nonSignee;
  const page = await rouvrir(context);
  const { dephasage } = await releve(page);
  await cliquerEtAttendre(
    page,
    "#demarrer-application",
    `cycle:demarrage-refuse:${C.applicationNonServie}`,
  );
  expect(await demarrages(page)).toEqual([]);
  expect(dephasage).toMatchObject({ issue: "mettre-a-jour", plusTard: false });

  // La personne garde deux issues, et la page les dit : sauvegarder, ou mettre à jour.
  await expect(page.locator("#plus-tard")).toBeHidden();
  await expect(page.locator("#sauvegarder-avant-mise-a-jour")).toBeEnabled();
  await expect(page.locator("#mise-a-jour-texte")).toContainText("faites une sauvegarde");
  await expect(page.locator("#mise-a-jour-plus-tard-texte")).toContainText(
    "il faut la mettre à jour",
  );
  await expect(page.locator("#mise-a-jour-plus-tard-texte")).toContainText(
    "données restent intactes",
  );
  await cliquerEtAttendre(page, "#mettre-a-jour-l-application", "cycle:application-demarree");
  expect(await demarrages(page)).toEqual([
    expect.objectContaining({ version: VERSION_INSTALLEE, horsConnexion: true }),
  ]);
});

test("migration interrompue vers une version plus récente que l'installée : elle n'est pas reprise", async ({
  context,
}) => {
  // Même schéma que la cible : seule la VERSION dit que la 1.1.0 n'est pas celle qui migrait.
  const origine = await coffreInstalle(context, {
    app: {
      version: "1.0.0",
      schema: SCHEMA_1_0,
      migration: { version: "1.3.0", schema: SCHEMA_1_1 },
    },
  });
  origine.etat.servie = origine.versions.nonSignee;
  const page = await rouvrir(context);
  const { dephasage } = await releve(page);
  expect(dephasage).toMatchObject({ issue: "refus", code: C.miseAJourInterrompue });
  await expect(page.locator("#mettre-a-jour-l-application")).toBeHidden();
  await cliquerEtAttendre(
    page,
    "#demarrer-application",
    `cycle:demarrage-refuse:${C.miseAJourInterrompue}`,
  );
  expect(await demarrages(page)).toEqual([]);
});
