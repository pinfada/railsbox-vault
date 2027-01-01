// LE STOCKAGE DE L'ADRESSE APPLICATIVE, D'UNE APPLICATION À L'AUTRE (#603, #616, ADR 0068).
//
// Le parcours est celui d'une personne : elle crée un coffre, démarre son application, la rouvre, puis en
// ouvre une autre. Le coffre est VRAI — phrase, volume dans l'OPFS, Worker de confiance, courtier, Service
// Worker du cadre, page de vidage. Ce que chaque application LIT est envoyé par elle au guest, comme une
// page Rails enverrait un formulaire : Playwright n'a pas à entrer dans un cadre imbriqué pour le savoir.
//
// Ce qui est REMPLACÉ : la machine virtuelle (`bootEtVerifier`), par un guest qui sert deux pages et garde
// ce qu'on lui envoie ; et le manifeste du volume, posé comme une installation l'aurait laissé.
//
// Le CLOISONNEMENT du stockage par site, que Playwright coupe (#615), est remis par les projets
// `stockage-applicatif-*`. Le premier scénario en porte le témoin.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "../support/test.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";
import { ADRESSE_DU_SERVICE_WORKER } from "../../public/cadre/contrat-du-cadre.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { CLE_DU_REPERE } from "../../src/coquille/stockage-applicatif.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";

const DELAI = 20_000;
const PHRASE = "une phrase assez longue pour changer d'application";
const SCHEMA = "20260101000002";
const VIDE = { localStorage: 0, sessionStorage: 0, indexedDB: 0, caches: 0, opfs: 0, cookies: 0 };

/** Ce que chaque page applicative exécute : lire ce qu'elle trouve, le dire, puis déposer. */
const SCRIPT_DE_L_APPLICATION = `
  const lire = async () => ({
    localStorage: localStorage.length,
    sessionStorage: sessionStorage.length,
    indexedDB: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    opfs: (await Array.fromAsync((await navigator.storage.getDirectory()).keys())).length,
    cookies: document.cookie === "" ? 0 : document.cookie.split(";").length,
  });
  const ouvrirLaBase = () => new Promise((rendre, rejeter) => {
    const requete = indexedDB.open("brouillons", 1);
    requete.onupgradeneeded = () => requete.result.createObjectStore("textes");
    requete.onsuccess = () => { requete.result.close(); rendre(); };
    requete.onerror = () => rejeter(requete.error);
  });
  const deposer = async () => {
    localStorage.setItem("getItem", "un nom choisi pour ne pas être énuméré");
    sessionStorage.setItem("brouillon", "secret");
    await ouvrirLaBase();
    await (await caches.open("pages")).put("/note", new Response("secret"));
    await (await navigator.storage.getDirectory()).getFileHandle("secret.txt", { create: true });
    document.cookie = "brouillon=secret; SameSite=None; Secure; Partitioned; path=/";
  };
  const workerPartage = () => new Promise((rendre) => {
    try {
      const partage = new SharedWorker("/partage.js");
      partage.onerror = () => rendre("refuse");
      partage.port.onmessage = () => rendre("demarre");
      partage.port.start();
    } catch (erreur) { rendre("refuse:" + erreur.name); }
    setTimeout(() => rendre("sans-reponse"), 5000);
  });
  const lu = await lire();
  const partage = await workerPartage();
  let depot = "fait";
  try { await deposer(); } catch (erreur) { depot = String(erreur); }
  await fetch("/constat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ application: document.title, lu, partage, controleur: navigator.serviceWorker.controller?.scriptURL, depot, apres: await lire() }),
  });
`;

/** Le guest d'épreuve : une page, le script d'un Worker partagé, et ce que la page lui envoie. */
const MACHINE_D_EPREUVE = `
  globalThis.constats = [];
  globalThis.demarrages = 0;
  const octets = (texte) => new TextEncoder().encode(texte);
  const reponse = (statut, type, texte) => ({
    statut, entetes: { "content-type": type }, entetesRepetees: [], corps: octets(texte),
  });
  export async function bootEtVerifier(options) {
    globalThis.demarrages += 1;
    await options.avantLeBoot({ reserveComplete: true });
    await globalThis.premierRefus;
    const nom = options.manifest.app.id;
    const page = "<!doctype html><html lang='fr'><head><meta charset='utf-8'><title>" + nom +
      "</title></head><body><main>" + nom + "</main><script type='module'>" +
      ${JSON.stringify(SCRIPT_DE_L_APPLICATION)} + "</scr" + "ipt></body></html>";
    return {
      volume: options.volume, volumeBytes: 0, bootMilliseconds: 1, healthMilliseconds: 1,
      usedSnapshot: false, counts: { "flush-ack": 0 }, failures: [], schema: null,
      fermer: async () => null,
      requeteHttp: async (methode, chemin, { body }) => {
        if (chemin === "/constat") {
          globalThis.constats.push(JSON.parse(new TextDecoder().decode(body)));
          return reponse(200, "text/plain", "ok");
        }
        if (chemin === "/partage.js") {
          return reponse(200, "text/javascript", "onconnect = (e) => e.ports[0].postMessage('vivant');");
        }
        return reponse(200, "text/html; charset=utf-8", page);
      },
    };
  }
`;

/**
 * L'ORDRE FORCÉ : le démarrage n'aboutit qu'une fois la première page du cadre REFUSÉE, et aussitôt après.
 * L'annonce du démarrage part donc juste derrière ce refus, pendant que le cadre navigue encore.
 */
const DEMARRER_JUSTE_APRES_UN_REFUS = `
  const poster = MessagePort.prototype.postMessage;
  globalThis.premierRefus = new Promise((rendre) => {
    MessagePort.prototype.postMessage = function (message, ...suite) {
      poster.call(this, message, ...suite);
      if (message?.code === ${JSON.stringify(C.applicationNonDemarree)}) rendre();
    };
  });
`;

function descripteur(id) {
  return {
    descripteurVersion: 3,
    application: { id, version: "1.0.0", schema: SCHEMA },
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
    prefixeDesArtefacts: "/artifacts/essai/",
  };
}

function manifeste(id) {
  return new TextDecoder().decode(
    serializeManifest(
      createManifest({
        runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
        app: { id, version: "1.0.0", schema: SCHEMA },
        volumeSize: SECTOR_SIZE * 16,
        volume: { id: IDENTIFIANT_DU_COFFRE, algorithm: "aes-256-gcm" },
      }),
    ),
  );
}

const releve = async (page) => JSON.parse(await page.locator("#coquille-rapport").textContent());
const workerDeConfiance = (page) =>
  page.workers().find((w) => new URL(w.url()).pathname === "/runtime-worker.mjs");
const repere = (page) => page.evaluate((cle) => localStorage.getItem(cle), CLE_DU_REPERE);

/** L'adresse du coffre sert `etat.application`, et peut cesser de servir la réponse qui efface. */
async function hebergeur(context) {
  const etat = { application: "app-a", effacements: 0, effacementServi: true, prelude: "" };
  await context.route("**/artifacts/**", (route) =>
    new URL(route.request().url()).pathname === "/artifacts/application.json"
      ? route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(descripteur(etat.application)),
        })
      : route.fulfill({ status: 404, body: "" }),
  );
  await context.route("**/src/vm/boot-de-reference.mjs", (route) =>
    route.fulfill({
      contentType: "text/javascript; charset=utf-8",
      body: etat.prelude + MACHINE_D_EPREUVE,
    }),
  );
  // Le CHEMIN exact : un motif « **/cadre/vider.txt » prendrait aussi l'adresse de la coquille qui le cite.
  const efface = (url) => url.pathname === "/cadre/vider.txt";
  await context.route(efface, (route) => {
    etat.effacements += 1;
    return etat.effacementServi ? route.continue() : route.fulfill({ status: 503, body: "" });
  });
  return etat;
}

async function charger(context, parametres = "") {
  const page = await context.newPage();
  const adresse = `${SHELL_ORIGIN}/index.html?vue=complete${parametres}`;
  await page.goto(adresse, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  return page;
}

async function deverrouiller(page) {
  await page.fill("#saisie-phrase", PHRASE);
  await page.click("#ouvrir-par-phrase");
  await expect
    .poll(async () => (await releve(page)).dephasage?.issue ?? null, { timeout: DELAI })
    .not.toBeNull();
}

/** Crée un coffre, et pose le manifeste que l'installation de `id` y aurait laissé. */
async function creerUnCoffre(context, id, parametres) {
  const page = await charger(context, parametres);
  await deverrouiller(page);
  await page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const flux = await (
      await dossier.getFileHandle("application.manifest", { create: true })
    ).createWritable();
    await flux.write(texte);
    await flux.close();
  }, manifeste(id));
  return page;
}

async function rouvrir(context) {
  const page = await charger(context);
  await deverrouiller(page);
  return page;
}

/** Démarre, et attend la ligne d'état qui conclut. */
async function demarrer(page) {
  await page.click("#demarrer-application");
  const ligne = page.locator("#cycle-etat");
  await expect(ligne).toHaveText(/^cycle:(application-demarree|demarrage-refuse)/, {
    timeout: DELAI,
  });
  return ligne.textContent();
}

/** Démarre l'application, et rend ce qu'elle a dit au guest. */
async function ouvrirLApplication(page) {
  expect(await demarrer(page)).toBe("cycle:application-demarree");
  await expect
    .poll(() => workerDeConfiance(page).evaluate(() => globalThis.constats.length), {
      timeout: DELAI,
    })
    .toBe(1);
  return workerDeConfiance(page).evaluate(() => globalThis.constats[0]);
}

/** Le coffre disparaît de ce navigateur ; le stockage de l'adresse applicative, lui, reste. */
async function effacerLeCoffre(context) {
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/src/coquille/contrat-du-vidage.mjs`);
  await page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    for await (const nom of racine.keys()) await racine.removeEntry(nom, { recursive: true });
  });
  await page.close();
}

test.beforeEach(({ browserName }) => {
  test.skip(
    browserName === "webkit" && !test.info().title.startsWith("la page de vidage"),
    "WebKit : aucun coffre ne s'y ouvre (pas d'OPFS synchrone), docs/compatibility.md",
  );
});

test("une AUTRE application ne trouve rien de la précédente ; la même retrouve tout", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  const premiere = await creerUnCoffre(context, "app-a");
  const constatA = await ouvrirLApplication(premiere);
  expect(constatA).toMatchObject({ application: "app-a", lu: VIDE, depot: "fait" });
  const depose = constatA.apres;
  expect(depose).toMatchObject({ localStorage: 1, indexedDB: 1, caches: 1, opfs: 1 });
  await premiere.close();

  // Témoin : le cloisonnement du stockage est celui d'un navigateur livré, pas celui de Playwright.
  const direct = await context.newPage();
  await direct.goto(`${APP_ORIGIN}/src/coquille/contrat-du-vidage.mjs`);
  expect(await direct.evaluate(() => localStorage.length), "stockage non cloisonné").toBe(0);
  await direct.close();

  // La MÊME application, rouverte : rien n'est effacé, rien n'est demandé à l'adresse applicative.
  const effacementsAvant = origine.effacements;
  const seconde = await rouvrir(context);
  const constatRouvert = await ouvrirLApplication(seconde);
  expect(constatRouvert.lu).toMatchObject({ localStorage: 1, indexedDB: 1, caches: 1, opfs: 1 });
  const conduiteRouverte = (await releve(seconde)).stockageApplicatif;
  const effacementsApres = origine.effacements;
  await seconde.close();

  // Une AUTRE application, dans un coffre neuf : elle ne trouve rien.
  await effacerLeCoffre(context);
  origine.application = "app-b";
  const troisieme = await creerUnCoffre(context, "app-b");
  const constatB = await ouvrirLApplication(troisieme);
  expect(constatB).toMatchObject({ application: "app-b", lu: VIDE });
  expect((await releve(troisieme)).stockageApplicatif).toBe("vider");
  expect(conduiteRouverte).toBe("garder");
  expect(effacementsApres).toBe(effacementsAvant);
});

test("un coffre NEUF vide toujours, même pour la même application", async ({ context }) => {
  await hebergeur(context);
  const page = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(page);
  await page.close();
  await effacerLeCoffre(context);
  const neuf = await creerUnCoffre(context, "app-a");
  const repereAvant = await repere(neuf);
  expect((await ouvrirLApplication(neuf)).lu).toEqual(VIDE);
  expect(repereAvant).toBe("a-vider");
});

test("un coffre d'AVANT le repère, déjà servi, ne perd rien", async ({ context }) => {
  const origine = await hebergeur(context);
  const page = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(page);
  // Ce que laissait la version précédente : l'application et son stockage, et aucun repère.
  await page.evaluate((cle) => localStorage.removeItem(cle), CLE_DU_REPERE);
  await page.close();
  const effacementsAvant = origine.effacements;
  const ancien = await rouvrir(context);
  const constat = await ouvrirLApplication(ancien);
  expect(constat.lu).toMatchObject({ localStorage: 1, indexedDB: 1, caches: 1, opfs: 1 });
  expect((await releve(ancien)).stockageApplicatif).toBe("adopter");
  expect(await repere(ancien)).toBe("application:app:app-a");
  expect(origine.effacements).toBe(effacementsAvant);
});

test("vidage REFUSÉ : l'application n'est pas ouverte, l'écran dit quoi faire, et réessayer marche", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  origine.effacementServi = false;
  const page = await creerUnCoffre(context, "app-a");
  expect(await demarrer(page)).toBe(`cycle:demarrage-refuse:${C.stockageApplicatifNonVide}`);
  await expect(page.locator("#document-applicatif"), "aucun cadre n'est créé").toHaveCount(0);
  expect(await workerDeConfiance(page).evaluate(() => globalThis.demarrages ?? 0)).toBe(0);
  const refus = page.locator("#parcours-refus");
  await expect(refus).toContainText("Fermez les autres onglets");
  await expect(refus).toContainText("cliquez de nouveau sur « Démarrer l'application »");
  await expect(refus).toContainText("fermez complètement votre navigateur");
  expect(await repere(page)).toBe("a-vider");

  origine.effacementServi = true;
  expect((await ouvrirLApplication(page)).lu).toEqual(VIDE);
  expect(await repere(page)).toBe("application:app:app-a");
});

test("l'adresse sert une AUTRE application entre la préparation et le démarrage : refusé", async ({
  context,
}) => {
  await hebergeur(context);
  const page = await creerUnCoffre(context, "app-a");
  const rendu = await page.evaluate(async () => {
    const { demarrerLaVm } = await import("/src/coquille/application-de-reference.mjs");
    const sansCle = { cleDeVolume: undefined, applicationPreparee: "app:app-b" };
    const { demarree, code } = await demarrerLaVm(sansCle);
    return { demarree, code };
  });
  expect(rendu).toEqual({ demarree: false, code: C.stockageApplicatifNonVide });
});

test("un Worker PARTAGÉ ne démarre pas dans le cadre (#616)", async ({ context }) => {
  await hebergeur(context);
  const page = await creerUnCoffre(context, "app-a");
  expect((await ouvrirLApplication(page)).partage).toMatch(/^refuse/);
});

test("un LIEN qui demande le cadre d'avance n'empêche pas d'ouvrir, même s'il faut vider", async ({
  context,
}) => {
  await hebergeur(context);
  const lien = "&document-applicatif=/document-applicatif.html";
  const page = await creerUnCoffre(context, "app-a", lien);
  await expect(page.locator("#document-applicatif")).toHaveCount(1);
  expect((await ouvrirLApplication(page)).lu).toEqual(VIDE);
  expect((await releve(page)).stockageApplicatif).toBe("vider");
  await expect(page.locator("#document-applicatif")).toHaveCount(1);
});

test("un LIEN vers une réponse réservée ne la fait pas charger : rien n'est effacé", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  const premiere = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(premiere);
  await premiere.close();
  const avant = origine.effacements;
  const page = await charger(context, "&document-applicatif=/cadre/vider.txt");
  await expect(page.locator("#document-applicatif")).toHaveAttribute(
    "src",
    `${APP_ORIGIN}/document-applicatif.html`,
  );
  await deverrouiller(page);
  expect((await ouvrirLApplication(page)).lu).toMatchObject({ localStorage: 1, indexedDB: 1 });
  expect(origine.effacements).toBe(avant);
});

test("un navigateur d'AVANT : l'application ne s'ouvre que sous le Service Worker à jour (#616)", async ({
  context,
}) => {
  await hebergeur(context);
  const premiere = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(premiere);
  // L'ancien Service Worker reprend l'adresse, comme dans un profil d'avant ce changement.
  const courtier = await (
    await premiere.locator("#document-applicatif").elementHandle()
  ).contentFrame();
  await courtier.evaluate(async () => {
    const pris = new Promise((suite) =>
      navigator.serviceWorker.addEventListener("controllerchange", suite, { once: true }),
    );
    await navigator.serviceWorker.register("/service-worker-du-cadre.mjs", { type: "module" });
    await pris;
  });
  await premiere.close();
  const constat = await ouvrirLApplication(await rouvrir(context));
  expect(constat.controleur).toBe(`${APP_ORIGIN}${ADRESSE_DU_SERVICE_WORKER}`);
  expect(constat.partage).toMatch(/^refuse/);
  expect(constat.lu).toMatchObject({ localStorage: 1, indexedDB: 1, caches: 1, opfs: 1 });
});

test("une page demandée juste AVANT la mise en service finit par s'afficher", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  origine.prelude = DEMARRER_JUSTE_APRES_UN_REFUS;
  const page = await creerUnCoffre(context, "app-a");
  expect((await ouvrirLApplication(page)).application).toBe("app-a");
});

test("la page de vidage efface tout ce qu'un cadre de la même adresse a laissé", async ({
  context,
  playwright,
  browserName,
}) => {
  // WebKit n'offre l'OPFS qu'à un profil sur disque : sans lui, la relecture échoue, et la page a raison
  // de ne pas répondre « vide ».
  const dossier = await mkdtemp(path.join(tmpdir(), "vidage-"));
  const durable =
    browserName === "webkit" ? await playwright.webkit.launchPersistentContext(dossier) : null;
  const page = await (durable ?? context).newPage();
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });

  /** Un cadre de l'adresse applicative, sous le bac à sable du produit, où l'épreuve agit. */
  const dansUnCadre = async (geste) => {
    await page.evaluate(
      (adresse) =>
        new Promise((rendre) => {
          const cadre = document.createElement("iframe");
          cadre.id = "cadre-d-epreuve";
          cadre.setAttribute("sandbox", "allow-scripts allow-same-origin");
          cadre.addEventListener("load", rendre, { once: true });
          cadre.src = adresse;
          document.body.append(cadre);
        }),
      `${APP_ORIGIN}/index.html`,
    );
    const cadre = await (await page.locator("#cadre-d-epreuve").elementHandle()).contentFrame();
    const rendu = await cadre.evaluate(geste);
    await page.evaluate(() => document.querySelector("#cadre-d-epreuve").remove());
    return rendu;
  };
  const compter = async () => ({
    localStorage: localStorage.length,
    sessionStorage: sessionStorage.length,
    indexedDB: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    opfs: (await Array.fromAsync((await navigator.storage.getDirectory()).keys())).length,
  });

  await dansUnCadre(async () => {
    localStorage.setItem("getItem", "secret");
    sessionStorage.setItem("brouillon", "secret");
    await new Promise((rendre) => {
      const requete = indexedDB.open("brouillons", 1);
      requete.onsuccess = () => {
        requete.result.close();
        rendre();
      };
    });
    await (await caches.open("pages")).put("/note", new Response("secret"));
    await (await navigator.storage.getDirectory()).getFileHandle("secret.txt", { create: true });
  });
  expect(await dansUnCadre(compter), "témoin : le dépôt est relu sans vidage").toMatchObject({
    indexedDB: 1,
    caches: 1,
    opfs: 1,
  });

  const rendu = await page.evaluate(async (origineApplicative) => {
    const { viderLAdresseApplicative } = await import("/coquille/vidage-applicatif.mjs");
    return viderLAdresseApplicative({ origineApplicative, emplacement: document.body });
  }, APP_ORIGIN);
  expect(rendu).toEqual({ vide: true });
  expect(await dansUnCadre(compter)).toEqual({
    localStorage: 0,
    sessionStorage: 0,
    indexedDB: 0,
    caches: 0,
    opfs: 0,
  });
  await durable?.close();
  await rm(dossier, { recursive: true, force: true });
});
