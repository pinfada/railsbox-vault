/* global document, window */
// Parcours de produit sur une origine et un profil temporaires ; aucun coffre personnel n'est écrit.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer as creerServeurHttp, request as requeteHttp } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { RACINE_DEPOT } from "./boot-reference.mjs";
import { preparerImagesNavigateur } from "./preparer-images-navigateur.mjs";
import { compresserDeterministe, mesurerEnFlux } from "../paquet/compression.mjs";
import {
  construireDescripteurExperimental,
  descripteurDuPaquetExperimental,
  descripteurDuPaquetStandard,
} from "../paquet/descripteur-experimental.mjs";
import { empreinteInventaire } from "../../src/vm/empreinte-inventaire.mjs";
import { securityHeaders } from "../serve-headers.mjs";
import { demarrer as servirPublication } from "../publier-servir.mjs";

async function portLibre() {
  const serveur = createServer();
  await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
  const port = serveur.address().port;
  await new Promise((resolve) => serveur.close(resolve));
  return port;
}

async function portsLocaux() {
  for (let essai = 0; essai < 100; essai += 1) {
    const coquille = await portLibre();
    if (coquille >= 65535) continue;
    const serveur = createServer();
    const disponible = await new Promise((resolve) => {
      serveur.once("error", () => resolve(false));
      serveur.listen(coquille + 1, "localhost", () => resolve(true));
    });
    if (!disponible) continue;
    await new Promise((resolve) => serveur.close(resolve));
    return [coquille, coquille + 1];
  }
  throw new Error("Impossible de trouver deux ports locaux consécutifs.");
}

async function imageServie(fichier, nom, dossier) {
  const original = await mesurerEnFlux(fichier);
  const destination = join(dossier, nom);
  const comprime = await compresserDeterministe(fichier, destination);
  return {
    chemin: destination,
    declaration: {
      nom,
      octets: original.byteSize,
      sha256: original.sha256,
      compression: "gzip",
      transfertOctets: comprime.byteSize,
    },
  };
}

async function imageDuPaquet(partie, dossier) {
  if (basename(partie.servi.name) !== partie.servi.name || partie.servi.name.includes("\\"))
    throw new Error("Nom du transfert invalide.");
  const chemin = join(dossier, partie.servi.name);
  const observe = await mesurerEnFlux(chemin);
  if (observe.byteSize !== partie.servi.byteSize || observe.sha256 !== partie.servi.sha256)
    throw new Error("Transfert fabriqué incohérent avec son contrat.");
  return { chemin, declaration: { nom: partie.servi.name } };
}

const parent = resolve(tmpdir());
const dossier = mkdtempSync(join(parent, "vault-parcours-experimental-"));
if (
  dirname(resolve(dossier)) !== parent ||
  !basename(dossier).startsWith("vault-parcours-experimental-")
)
  throw new Error("Dossier temporaire inattendu.");
const serveurs = [];
const serveursPublies = [];
let navigateur;
let navigateurRestaure;
let proxy;
let surveillance;
let surveillanceRestauree;
try {
  console.log("Préparation des images et du contrat expérimental…");
  const scenario = process.env.VAULT_BANC_SCENARIO ?? "upkeep";
  if (!["upkeep", "rails-vierge", "rails-vierge-sqlite"].includes(scenario))
    throw new Error("Scénario inconnu.");
  const donneeMetier = process.env.VAULT_BANC_DONNEE_METIER === "1";
  if (donneeMetier && (scenario !== "upkeep" || process.env.VAULT_BANC_PREMIER_DEMARRAGE === "1"))
    throw new Error("La vérification métier exige le cycle complet de la fixture Upkeep.");
  const image = "railsbox-vault-experience:upkeep-inventaire-graine-test";
  const dossierPaquet = process.env.VAULT_BANC_PAQUET_MULTIBASES
    ? resolve(process.env.VAULT_BANC_PAQUET_MULTIBASES)
    : null;
  const contrat =
    dossierPaquet === null
      ? null
      : JSON.parse(
          readFileSync(
            join(
              dossierPaquet,
              scenario === "rails-vierge-sqlite"
                ? "paquet.json"
                : "paquet-multibases-experimental.json",
            ),
            "utf8",
          ),
        );
  const dossierRuntime = process.env.VAULT_BANC_RUNTIME_MULTIBASES
    ? resolve(process.env.VAULT_BANC_RUNTIME_MULTIBASES)
    : null;
  const runtime =
    dossierRuntime === null
      ? null
      : JSON.parse(
          readFileSync(join(dossierRuntime, "runtime-multibases-experimental.json"), "utf8"),
        );
  const images = await preparerImagesNavigateur(dossier, image, {
    paquetConstruit: contrat === null ? null : { dossier: dossierPaquet, contrat },
    runtimeConstruit: runtime === null ? null : { dossier: dossierRuntime, contrat: runtime },
  });
  const lecture =
    contrat === null
      ? spawnSync(
          "docker",
          [
            "run",
            "--rm",
            "--network",
            "none",
            "--entrypoint",
            "cat",
            image,
            "/app/db/.vault-inventaire.json",
          ],
          { encoding: "utf8", timeout: 30000 },
        )
      : null;
  if (lecture !== null && (lecture.error || lecture.status !== 0))
    throw new Error("Inventaire expérimental indisponible.");
  const inventaire = lecture === null ? null : JSON.parse(lecture.stdout);
  const [rootfs, paquet, graine] = await Promise.all([
    runtime === null
      ? imageServie(join(dossier, images.manifeste.boot.rootfs), "essai-rootfs.ext4.gz", dossier)
      : (async () => {
          const nom = runtime.rootfs.nom;
          if (basename(nom) !== nom || nom.includes("\\"))
            throw new Error("Nom du runtime invalide.");
          const chemin = join(dossierRuntime, nom);
          if ((await mesurerEnFlux(chemin)).byteSize !== runtime.rootfs.transfertOctets)
            throw new Error("Transfert du runtime incohérent avec son contrat.");
          return { chemin, declaration: runtime.rootfs };
        })(),
    contrat === null
      ? imageServie(join(dossier, "paquet.ext4"), "essai-paquet.ext4.gz", dossier)
      : imageDuPaquet(contrat.image, dossierPaquet),
    contrat === null
      ? imageServie(images.graine, "essai-graine.ext4.gz", dossier)
      : imageDuPaquet(contrat.graine, dossierPaquet),
  ]);
  const base = JSON.parse(readFileSync(join(RACINE_DEPOT, "artifacts/application.json"), "utf8"));
  delete base.precedent;
  if (runtime !== null) {
    base.runtime = runtime.runtime;
    base.boot = runtime.boot;
    base.prefixeDesArtefacts = runtime.prefixeDesArtefacts;
  }
  base.rootfs = rootfs.declaration;
  let descripteur;
  if (contrat !== null) {
    descripteur =
      scenario === "rails-vierge-sqlite"
        ? descripteurDuPaquetStandard(base, contrat)
        : descripteurDuPaquetExperimental(base, contrat);
    if (
      scenario === "upkeep" &&
      (descripteur.application.id !== "upkeep" ||
        !descripteur.application.variables.includes("UPKEEP_PASSWORD"))
    )
      throw new Error("Ce scénario d'authentification exige son paquet Upkeep de test.");
    if (scenario === "rails-vierge" && descripteur.application.variables.length !== 0)
      throw new Error("Le scénario Rails vierge exige un paquet sans paramètre applicatif.");
  } else {
    if (scenario !== "upkeep")
      throw new Error("Le scénario Rails vierge exige un paquet fabriqué.");
    base.application = {
      id: "upkeep",
      version: "0.0.0-git.31019d9",
      schema: inventaire.schemas.primary,
    };
    base.paquet = paquet.declaration;
    base.graine = { ...graine.declaration, disqueOctets: graine.declaration.octets };
    descripteur = construireDescripteurExperimental(base, {
      schemas: inventaire.schemas,
      variables: ["UPKEEP_PASSWORD"],
      empreinteInventaire: await empreinteInventaire(inventaire),
    });
  }
  const publication = process.env.VAULT_BANC_PUBLICATION
    ? resolve(process.env.VAULT_BANC_PUBLICATION)
    : null;
  const portPublie = Number(process.env.VAULT_BANC_PORT_PUBLIE);
  if (
    publication !== null &&
    (!Number.isInteger(portPublie) || portPublie < 1024 || portPublie >= 65535)
  )
    throw new Error("Port de publication de banc invalide.");
  const [portCoquille, portApplication] =
    publication === null ? await portsLocaux() : [portPublie, portPublie + 1];
  let portInterne = await portLibre();
  while (portInterne === portCoquille || portInterne === portApplication)
    portInterne = await portLibre();
  if (new Set([portCoquille, portInterne, portApplication]).size !== 3)
    throw new Error("Ports de test identiques.");
  const origine = `http://127.0.0.1:${portCoquille}`;
  const origineApplication = `http://localhost:${portApplication}`;
  if (publication === null) {
    serveurs.push(
      spawn(
        process.execPath,
        [
          "tools/serve.mjs",
          "--role",
          "shell",
          "--host",
          "127.0.0.1",
          "--port",
          String(portInterne),
          "--app-origin",
          origineApplication,
        ],
        { cwd: RACINE_DEPOT, stdio: "ignore", windowsHide: true },
      ),
    );
    serveurs.push(
      spawn(
        process.execPath,
        [
          "tools/serve.mjs",
          "--role",
          "app",
          "--host",
          "localhost",
          "--port",
          String(portApplication),
        ],
        { cwd: RACINE_DEPOT, stdio: "ignore", windowsHide: true },
      ),
    );
  }
  const remplacements = new Map([
    [rootfs.declaration.nom, rootfs.chemin],
    [paquet.declaration.nom, paquet.chemin],
    [graine.declaration.nom, graine.chemin],
  ]);
  if (runtime !== null) {
    for (const role of ["kernel", "initrd", "bios", "vgaBios"]) {
      const nom = runtime.boot[role];
      if (basename(nom) !== nom || nom.includes("\\") || remplacements.has(nom))
        throw new Error("Nom d'artefact du runtime invalide ou répété.");
      const chemin = join(dossierRuntime, nom);
      const observe = await mesurerEnFlux(chemin);
      const attendu = runtime.boot.empreintes[role];
      if (observe.byteSize !== attendu.octets || observe.sha256 !== attendu.sha256)
        throw new Error(`Artefact du runtime incohérent : ${role}.`);
      remplacements.set(nom, chemin);
    }
  }
  if (process.env.VAULT_BANC_DISTRIBUTION) {
    const distribution = resolve(process.env.VAULT_BANC_DISTRIBUTION);
    const declaration = JSON.parse(
      readFileSync(join(distribution, "artifacts", "application.json"), "utf8"),
    );
    assert.deepEqual(declaration, descripteur, "Le descripteur assemblé diffère du contrat testé.");
    for (const [nom, original] of remplacements) {
      const fichier = join(distribution, "artifacts", "reference-image", nom);
      assert.deepEqual(
        await mesurerEnFlux(fichier),
        await mesurerEnFlux(original),
        `Artefact assemblé différent : ${nom}.`,
      );
      remplacements.set(nom, fichier);
    }
    descripteur = declaration;
    console.log("Distribution assemblée vérifiée ; ses fichiers seront servis au navigateur.");
  }
  if (publication === null) {
    proxy = creerServeurHttp((requete, reponse) => {
      const chemin = new URL(requete.url, origine).pathname;
      const entetes = securityHeaders({
        role: "shell",
        pathname: chemin,
        appOrigin: origineApplication,
      });
      if (chemin === "/artifacts/application.json") {
        reponse.writeHead(200, { ...entetes, "Content-Type": "application/json; charset=utf-8" });
        reponse.end(JSON.stringify(descripteur));
        return;
      }
      const fichier = chemin.startsWith("/artifacts/reference-image/")
        ? remplacements.get(chemin.split("/").at(-1))
        : null;
      if (fichier) {
        reponse.writeHead(200, {
          ...entetes,
          "Content-Type": "application/octet-stream",
          "Content-Length": statSync(fichier).size,
        });
        const flux = createReadStream(fichier);
        flux.on("error", () => reponse.destroy());
        reponse.on("close", () => flux.destroy());
        flux.pipe(reponse);
        return;
      }
      const amont = requeteHttp(
        {
          hostname: "127.0.0.1",
          port: portInterne,
          method: requete.method,
          path: requete.url,
          headers: { ...requete.headers, host: `127.0.0.1:${portInterne}` },
        },
        (resultat) => {
          reponse.writeHead(resultat.statusCode, resultat.headers);
          resultat.pipe(reponse);
        },
      );
      amont.on("error", () => {
        if (!reponse.headersSent) reponse.writeHead(502);
        reponse.end();
      });
      requete.pipe(amont);
    });
    await new Promise((resolve) => proxy.listen(portCoquille, "127.0.0.1", resolve));
  } else {
    const racineCoquille = join(publication, "coquille");
    const declaration = JSON.parse(
      readFileSync(join(racineCoquille, "artifacts", "application.json"), "utf8"),
    );
    assert.deepEqual(declaration, descripteur, "Le descripteur publié diffère du paquet fabriqué.");
    for (const [nom, original] of remplacements) {
      const fichier = join(racineCoquille, "artifacts", "reference-image", nom);
      assert.deepEqual(
        await mesurerEnFlux(fichier),
        await mesurerEnFlux(original),
        `Artefact publié différent : ${nom}.`,
      );
    }
    serveursPublies.push(
      await servirPublication({
        arbre: racineCoquille,
        host: "127.0.0.1",
        port: portCoquille,
        retires: [],
      }),
    );
    serveursPublies.push(
      await servirPublication({
        arbre: join(publication, "application"),
        host: "localhost",
        port: portApplication,
        retires: [],
      }),
    );
    console.log("Arbres publiés servis directement, sans substitution des fichiers.");
  }
  for (const url of [`${origine}/index.html`, `${origineApplication}/document-applicatif.html`]) {
    let pret = false;
    for (let essai = 0; essai < 100 && !pret; essai += 1) {
      try {
        pret = (await fetch(url)).ok;
      } catch {
        /* serveur en cours de lancement */
      }
      if (!pret) await pause(100);
    }
    if (!pret) throw new Error("Serveur isolé indisponible.");
  }
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  navigateur = await chromium.launchPersistentContext(join(dossier, "profil"), {
    headless: true,
    ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  });
  const page = await navigateur.newPage();
  page.on("crash", () => console.error("Le processus de la page Chrome s'est arrêté."));
  page.on("pageerror", (erreur) => console.error(`Erreur de page : ${erreur.name}`));
  const phrase = "phrase temporaire du banc de migration suffisamment longue";
  const motDePasse = randomBytes(24).toString("hex");
  const bouton = (nom) => page.getByRole("button", { name: nom, exact: true });
  async function attendreDemarrage() {
    await page.waitForFunction(
      () =>
        /^cycle:(application-demarree|demarrage-refuse(?::.*)?|sans-application(?::.*)?)$/.test(
          document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: 900000 },
    );
    const etat = await page.locator("#cycle-etat").textContent();
    if (etat !== "cycle:application-demarree")
      throw new Error(
        `Démarrage refusé : ${etat} ; ${await page.locator("#parcours-refus").textContent()}`,
      );
  }
  console.log("Création du coffre expérimental dans Chrome…");
  await page.goto(`${origine}/index.html`);
  await page.locator('html[data-coquille="prete"]').waitFor({ timeout: 60000 });
  await bouton("Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(phrase);
  await bouton("Créer mon coffre").click();
  await bouton("Afficher mon code de récupération").click({ timeout: 120000 });
  const code = (
    await page.getByText(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/).textContent()
  ).trim();
  await bouton("J'ai recopié mon code").click();
  await Promise.all([page.waitForEvent("load"), bouton("Verrouiller mon coffre").click()]);
  const champ = page.getByLabel("Code de récupération", { exact: true });
  await champ.fill(code, { timeout: 120000 });
  await champ.press("Enter");
  await page
    .getByRole("heading", { name: "Travailler dans l'application", exact: true })
    .waitFor({ timeout: 120000 });
  console.log("Premier démarrage de la VM…");
  await bouton("Démarrer l'application").click();
  surveillance = setInterval(async () => {
    try {
      const etat = await page.locator("#cycle-etat").textContent();
      const attente = await page.locator("#parcours-attente").textContent();
      console.log(`État du banc : ${etat} ${attente?.trim() ?? ""}`);
    } catch {
      // Le navigateur peut déjà être en cours de fermeture.
    }
  }, 45000);
  if (scenario === "upkeep") {
    await page.waitForFunction(
      () =>
        document.querySelector("dialog[open] #parametre-applicatif-0") !== null ||
        /^cycle:(demarrage-refuse|sans-application)(?::|$)/.test(
          document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: 900000 },
    );
    if ((await page.getByLabel("UPKEEP_PASSWORD").count()) === 0)
      throw new Error(
        `Démarrage refusé avant la saisie : ${await page.locator("#parcours-refus").textContent()}`,
      );
    await page.getByLabel("UPKEEP_PASSWORD").fill(motDePasse, { timeout: 900000 });
    await page.getByRole("dialog").getByRole("button", { name: "Continuer" }).click();
  }
  await attendreDemarrage();
  const application = page
    .frameLocator("#document-applicatif")
    .frameLocator("#application-servie-emplacement iframe");
  if (scenario === "upkeep") {
    try {
      await application.locator('input[type="password"]').fill(motDePasse, { timeout: 30000 });
    } catch (erreur) {
      for (const cadre of page.frames()) {
        const adresse = new URL(cadre.url());
        const contenu = await cadre
          .locator("body")
          .innerText({ timeout: 3000 })
          .catch(() => "indisponible");
        console.error(`Cadre ${adresse.origin}${adresse.pathname} : ${contenu.slice(0, 1000)}`);
      }
      throw erreur;
    }
    await application.locator('input[type="password"]').press("Enter");
    await application
      .getByRole("link", { name: "Areas", exact: true })
      .waitFor({ timeout: 120000 });
  } else {
    await application
      .getByText("The page you were looking for doesn't exist.", { exact: false })
      .waitFor({ timeout: 120000 });
    console.log(
      "Rails vierge répond avec sa page 404 attendue : aucune route racine n'est définie.",
    );
  }
  await page.locator('html[data-travail-pret="true"]').waitFor({ timeout: 30000 });
  const barre = await page.locator(".entete-du-coffre").boundingBox();
  assert.ok(barre && barre.height <= 48, "La barre du coffre doit rester discrète.");
  const menu = page.locator("#menu-du-coffre > summary");
  assert.equal(await menu.isVisible(), true, "Le menu du coffre doit rester accessible.");
  await page.locator("#document-applicatif").evaluate((element) => {
    window.cadreDuBanc = element;
  });
  await menu.click();
  assert.equal(await page.locator("#gestes-du-panneau #sauvegarder-le-coffre").isVisible(), true);
  await menu.click();
  assert.equal(
    await page
      .locator("#document-applicatif")
      .evaluate((element) => element === window.cadreDuBanc),
    true,
    "Ouvrir le menu ne doit pas remplacer le cadre de l'application.",
  );
  console.log(`Barre du coffre vérifiée : ${barre.height} px, actions accessibles.`);
  assert.equal(await page.locator("dialog").count(), 0);
  if (donneeMetier) {
    const nom = "Verification sauvegarde coffre";
    await application.getByRole("link", { name: "Log", exact: true }).click();
    await application.getByText("No maintenance completed yet.").waitFor({ timeout: 120000 });
    await application.getByRole("link", { name: /Upkeep/ }).click();
    await application.getByText(nom, { exact: true }).waitFor({ timeout: 120000 });
    const confirmer = (dialogue) => dialogue.accept();
    page.on("dialog", confirmer);
    try {
      await application.getByRole("button", { name: "Done", exact: true }).click();
      await application.getByRole("link", { name: "Log", exact: true }).click();
      await application.getByText(nom, { exact: true }).waitFor({ timeout: 120000 });
    } finally {
      page.off("dialog", confirmer);
    }
    console.log("Tâche de la fixture marquée comme terminée avant la sauvegarde.");
  }
  if (process.env.VAULT_BANC_PREMIER_DEMARRAGE === "1") {
    console.log("Premier démarrage et réponse applicative vérifiés.");
  } else {
    console.log("Application accessible ; fermeture et réouverture du coffre…");
    await page.locator("#menu-du-coffre > summary").click();
    await bouton("Continuer : Verrouiller et rouvrir").click();
    await Promise.all([page.waitForEvent("load"), bouton("Verrouiller mon coffre").click()]);
    try {
      await page.getByLabel("Votre phrase", { exact: true }).fill(phrase, { timeout: 30000 });
    } catch (erreur) {
      console.error(
        `Écran après verrouillage : ${(await page.locator("body").innerText()).slice(0, 3000)}`,
      );
      throw erreur;
    }
    await bouton("Ouvrir mon coffre").click();
    console.log("Sauvegarde du coffre expérimental…");
    const telechargement = page.waitForEvent("download", { timeout: 900000 });
    await bouton("Sauvegarder mon coffre").click({ timeout: 120000 });
    const sauvegarde = join(dossier, "sauvegarde-experimentale.rbvault");
    await (await telechargement).saveAs(sauvegarde);
    await bouton("Revenir à mon application").click({ timeout: 120000 });
    await bouton("Démarrer l'application").click({ timeout: 120000 });
    await page.waitForFunction(
      () =>
        document.querySelector("dialog[open]") !== null ||
        /^cycle:(application-demarree|demarrage-refuse(?::.*)?|sans-application(?::.*)?)$/.test(
          document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: 900000 },
    );
    assert.equal(
      await page.locator("dialog[open]").count(),
      0,
      "Le paramètre ne doit pas être redemandé.",
    );
    await attendreDemarrage();
    console.log("Réouverture réelle du coffre : application démarrée sans nouvelle saisie.");
    console.log("Restauration dans un second profil Chrome temporaire…");
    navigateurRestaure = await chromium.launchPersistentContext(join(dossier, "profil-restaure"), {
      headless: true,
      ...(existsSync(chrome) ? { executablePath: chrome } : {}),
    });
    const pageRestauree = await navigateurRestaure.newPage();
    surveillanceRestauree = setInterval(async () => {
      try {
        const titre = await pageRestauree.locator("#parcours-titre").textContent();
        const etat = await pageRestauree.locator("#cycle-etat").textContent();
        const refus = await pageRestauree.locator("#parcours-refus").textContent();
        console.log(`Profil restauré : ${titre?.trim()} ; ${etat?.trim()} ; ${refus?.trim()}`);
      } catch {
        // La page peut être en cours de chargement ou de fermeture.
      }
    }, 45000);
    const boutonRestaure = (nom) => pageRestauree.getByRole("button", { name: nom, exact: true });
    await pageRestauree.goto(`${origine}/index.html`);
    await pageRestauree.locator('html[data-coquille="prete"]').waitFor({ timeout: 60000 });
    await boutonRestaure("J'ai déjà une sauvegarde").click();
    await pageRestauree
      .getByLabel("Fichier de sauvegarde", { exact: true })
      .setInputFiles(sauvegarde);
    await boutonRestaure("Restaurer ma sauvegarde sur cet appareil").click();
    await pageRestauree.waitForFunction(
      () => {
        const champ = document.querySelector("#saisie-code");
        const refus = document.querySelector("#parcours-refus")?.textContent?.trim();
        return (champ && champ.getClientRects().length > 0) || Boolean(refus);
      },
      null,
      { timeout: 900000 },
    );
    const refusRestauration = (
      await pageRestauree.locator("#parcours-refus").textContent()
    )?.trim();
    if (refusRestauration) throw new Error(`Restauration refusée : ${refusRestauration}`);
    await pageRestauree
      .getByLabel("Code de récupération", { exact: true })
      .fill(code, { timeout: 900000 });
    await boutonRestaure("Ouvrir mon coffre avec le code").click();
    await boutonRestaure("Revenir à mon application").click({ timeout: 120000 });
    await boutonRestaure("Démarrer l'application").click({ timeout: 120000 });
    await pageRestauree.waitForFunction(
      () =>
        document.querySelector("dialog[open]") !== null ||
        /^cycle:(application-demarree|demarrage-refuse(?::.*)?|sans-application(?::.*)?)$/.test(
          document.querySelector("#cycle-etat")?.textContent ?? "",
        ),
      null,
      { timeout: 900000 },
    );
    assert.equal(
      await pageRestauree.locator("dialog[open]").count(),
      0,
      "Le paramètre restauré ne doit pas être redemandé.",
    );
    assert.equal(
      await pageRestauree.locator("#cycle-etat").textContent(),
      "cycle:application-demarree",
    );
    const applicationRestauree = pageRestauree
      .frameLocator("#document-applicatif")
      .frameLocator("#application-servie-emplacement iframe");
    if (scenario === "upkeep") {
      await applicationRestauree
        .locator('input[type="password"]')
        .fill(motDePasse, { timeout: 120000 });
      await applicationRestauree.locator('input[type="password"]').press("Enter");
      await applicationRestauree
        .getByRole("link", { name: "Areas", exact: true })
        .waitFor({ timeout: 120000 });
      if (donneeMetier) {
        await applicationRestauree.getByRole("link", { name: "Log", exact: true }).click();
        await applicationRestauree
          .getByText("Verification sauvegarde coffre", { exact: true })
          .waitFor({ timeout: 120000 });
        console.log("Modification métier retrouvée dans le journal après restauration.");
      }
      console.log("Connexion Upkeep vérifiée après restauration dans le second profil.");
    } else {
      await applicationRestauree
        .getByText("The page you were looking for doesn't exist.", { exact: false })
        .waitFor({ timeout: 120000 });
      console.log("Réponse Rails vierge vérifiée après restauration.");
    }
    console.log(
      "Sauvegarde et restauration expérimentales : application redémarrée sans nouvelle saisie.",
    );
  }
} finally {
  clearInterval(surveillance);
  clearInterval(surveillanceRestauree);
  await navigateurRestaure?.close();
  await navigateur?.close();
  if (proxy) await new Promise((resolve) => proxy.close(resolve));
  for (const serveur of serveursPublies) await serveur.arreter();
  for (const serveur of serveurs) serveur.kill();
  rmSync(dossier, { recursive: true, force: true });
}
