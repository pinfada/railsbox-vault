// L'ADRESSE APPLICATIVE EST VIDE QUAND NAÎT UN COFFRE (#603, ADR 0069).
//
// Le parcours est celui d'une personne : elle crée un coffre, démarre son application, la rouvre, perd son
// coffre, en crée ou en restaure un autre. Le coffre est VRAI — phrase, volume dans l'OPFS, Worker de
// confiance, courtier, page de vidage. Ce que chaque application LIT est envoyé par elle au guest, comme une
// page Rails enverrait un formulaire : Playwright n'a pas à entrer dans un cadre imbriqué pour le savoir.
//
// Ce qui est REMPLACÉ : la machine virtuelle (`bootEtVerifier`), par un guest qui sert une page et garde ce
// qu'on lui envoie ; et le manifeste du volume, posé comme une installation l'aurait laissé.
//
// Le CLOISONNEMENT du stockage par site, que Playwright coupe (#615), est remis par les projets
// `stockage-applicatif-*`. Le premier scénario en porte le témoin.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "../support/test.mjs";
import { APPLICATION_SAUVEGARDEE, octetsDUneSauvegarde } from "../support/sauvegarde-de-coffre.mjs";
import { poserLeRejetDansLeWorker } from "../support/rejet-opfs-worker.mjs";
import { EMPREINTES_DU_BOOT_D_EPREUVE } from "../support/empreintes-du-boot.mjs";
import { IDENTIFIANT_DU_COFFRE } from "../../src/coquille/identites-du-coffre.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { createManifest, serializeManifest } from "../../src/vm/volume-manifest.mjs";

const DELAI = 20_000;
const PHRASE = "une phrase assez longue pour changer d'application";
const SCHEMA = "20260101000002";
const VIDE = { localStorage: 0, sessionStorage: 0, indexedDB: 0, caches: 0, opfs: 0, cookies: 0 };

/** Un chemin que seule l'application connaît : aucun script ne peut y retrouver un cookie. */
const CHEMIN_SECRET = "/src/coquille/";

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
    document.cookie = "cache=secret; SameSite=None; Secure; Partitioned; path=${CHEMIN_SECRET}";
  };
  const lu = await lire();
  let depot = "fait";
  try { await deposer(); } catch (erreur) { depot = String(erreur); }
  await fetch("/constat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ application: document.title, lu, depot, apres: await lire() }),
  });
`;

/** Le guest d'épreuve : une page, et ce que la page lui envoie. */
const MACHINE_D_EPREUVE = `
  globalThis.constats = [];
  const octets = (texte) => new TextEncoder().encode(texte);
  const reponse = (statut, type, texte) => ({
    statut, entetes: { "content-type": type }, entetesRepetees: [], corps: octets(texte),
  });
  export async function bootEtVerifier(options) {
    await options.avantLeBoot({ reserveComplete: true });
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
        return reponse(200, "text/html; charset=utf-8", page);
      },
    };
  }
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
/** L'adresse du coffre sert `etat.application`, et peut servir la réponse qui efface SANS son en-tête. */
async function hebergeur(context) {
  const etat = { application: "app-a", effacements: 0, effacementServi: true };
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
      body: MACHINE_D_EPREUVE,
    }),
  );
  // Le CHEMIN exact : un motif « **/cadre/vider.txt » prendrait aussi l'adresse de la coquille qui le cite.
  const efface = (url) => url.pathname === "/cadre/vider.txt";
  await context.route(efface, (route) => {
    etat.effacements += 1;
    return etat.effacementServi ? route.continue() : route.fulfill({ status: 200, body: "" });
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

/** Ouvre ou crée le coffre par `geste`, puis pose le manifeste que l'installation de `id` y laisserait. */
async function poserLeManifeste(page, id, geste) {
  await geste();
  await page.evaluate(async (texte) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const flux = await (
      await dossier.getFileHandle("application.manifest", { create: true })
    ).createWritable();
    await flux.write(texte);
    await flux.close();
  }, manifeste(id));
}

async function creerUnCoffre(context, id) {
  const page = await charger(context);
  await poserLeManifeste(page, id, () => deverrouiller(page));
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

const fichiersDuCoffre = (page) =>
  page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle("vault-volumes", { create: true });
    const noms = [];
    for await (const [nom, fichier] of dossier.entries()) {
      // Le fichier vide est celui que la prise du verrou laisse : il n'est pas un volume.
      if ((await fichier.getFile()).size > 0) noms.push(nom);
    }
    return noms;
  });

/** Un fichier de sauvegarde VRAI, fabriqué par le module que le Worker sert. */
async function sauvegardeDuCoffre() {
  const buffer = Buffer.from(await octetsDUneSauvegarde());
  return { name: "coffre.rbvault", mimeType: "application/octet-stream", buffer };
}

/** Restaure, et attend la ligne d'état qui conclut. */
async function restaurer(page, fichier) {
  await page.setInputFiles("#archive-a-restaurer", fichier);
  await page.click("#restaurer-le-coffre");
  const ligne = page.locator("#portabilite-etat");
  await expect(ligne).toHaveText(/^portabilite:restaur(ee|ation-refusee)/, { timeout: DELAI });
  return ligne.textContent();
}

/** Une application a servi, puis son coffre a disparu : ce qu'elle a déposé est encore là. */
async function laisserDesBrouillons(context) {
  const page = await creerUnCoffre(context, "app-a");
  expect((await ouvrirLApplication(page)).depot).toBe("fait");
  await page.close();
  await effacerLeCoffre(context);
}

test("un coffre NEUF ne trouve rien du précédent ; le même coffre, rouvert, retrouve tout", async ({
  context,
}, info) => {
  const origine = await hebergeur(context);
  const premiere = await creerUnCoffre(context, "app-a");
  const constatA = await ouvrirLApplication(premiere);
  expect(constatA).toMatchObject({ application: "app-a", lu: VIDE, depot: "fait" });
  const DEPOSE = { localStorage: 1, indexedDB: 1, caches: 1, opfs: 1, cookies: 1 };
  expect(constatA.apres).toMatchObject(DEPOSE);
  await premiere.close();

  // Témoin : le cloisonnement du stockage est celui d'un navigateur livré, pas celui de Playwright.
  const direct = await context.newPage();
  await direct.goto(`${APP_ORIGIN}/src/coquille/contrat-du-vidage.mjs`);
  expect(await direct.evaluate(() => localStorage.length), "stockage non cloisonné").toBe(0);
  await direct.close();

  // Le coffre est là : rien n'est effacé, rien n'est demandé, et le cadre naît au chargement.
  const effacementsAvant = origine.effacements;
  const seconde = await charger(context);
  await expect(seconde.locator("#document-applicatif")).toHaveCount(1);
  await deverrouiller(seconde);
  const constatRouvert = await ouvrirLApplication(seconde);
  expect(constatRouvert.lu).toMatchObject(DEPOSE);
  expect(await cookiesDuCheminSecret(seconde), "témoin : le cookie caché est là").toBe("cache");
  expect((await releve(seconde)).mesures.vidageMs).toBeUndefined();
  expect(origine.effacements).toBe(effacementsAvant);
  await seconde.close();

  await effacerLeCoffre(context);
  origine.application = "app-b";
  const troisieme = await creerUnCoffre(context, "app-b");
  const { vidageMs } = (await releve(troisieme)).mesures;
  await info.attach(`vidage-${info.project.name}.json`, { body: JSON.stringify({ vidageMs }) });
  expect(typeof vidageMs).toBe("number");
  // Avant que B dépose à son tour.
  expect(await cookiesDuCheminSecret(troisieme), "le cookie d'un chemin inconnu a disparu").toBe(
    "",
  );
  expect(await ouvrirLApplication(troisieme)).toMatchObject({ application: "app-b", lu: VIDE });
});

/** Lit `geste` dans un cadre de la coquille, sous le bac à sable du produit, sans démarrer l'application. */
async function lireDansUnCadre(page, chemin, geste) {
  await page.evaluate(
    (adresse) =>
      new Promise((rendre) => {
        const cadre = Object.assign(document.createElement("iframe"), { id: "cadre-de-lecture" });
        cadre.setAttribute("sandbox", "allow-scripts allow-same-origin");
        cadre.addEventListener("load", rendre, { once: true });
        cadre.src = adresse;
        document.body.append(cadre);
      }),
    `${APP_ORIGIN}${chemin}`,
  );
  const cadre = await (await page.locator("#cadre-de-lecture").elementHandle()).contentFrame();
  const lu = await cadre.evaluate(geste);
  await page.evaluate(() => document.querySelector("#cadre-de-lecture").remove());
  return lu;
}

/** Les noms des cookies, au chemin que seule l'application A connaît. */
async function cookiesDuCheminSecret(page) {
  const chemin = `${CHEMIN_SECRET}contrat-du-vidage.mjs`;
  const lu = await lireDansUnCadre(page, chemin, () => document.cookie);
  return lu
    .split("; ")
    .map((paire) => paire.split("=")[0])
    .filter((nom) => nom === "cache")
    .join();
}

/** L'onglet quitte la coquille sans se fermer : son `sessionStorage` reste au navigateur. */
const quitterLaCoquille = (page) => page.goto(`${SHELL_ORIGIN}/src/coquille/contrat-du-vidage.mjs`);

/** Revient à la coquille dans CET onglet, et rend ce que l'application y lit. */
async function rouvrirDansCetOnglet(page) {
  await page.goto(`${SHELL_ORIGIN}/index.html?vue=complete`, { waitUntil: "commit" });
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await deverrouiller(page);
  return ouvrirLApplication(page);
}

/** A a servi dans `onglet`, resté ouvert ; puis A disparaît, et B naît et sert dans un autre onglet. */
async function changerDeCoffreAilleurs(context, origine, onglet) {
  await quitterLaCoquille(onglet);
  await effacerLeCoffre(context);
  origine.application = "app-b";
  const autre = await creerUnCoffre(context, "app-b");
  expect((await ouvrirLApplication(autre)).lu).toEqual(VIDE);
  await autre.close();
}

test("un onglet LAISSÉ OUVERT ne rend pas à B la session de A ; le même coffre y garde la sienne", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  const onglet = await creerUnCoffre(context, "app-a");
  expect((await ouvrirLApplication(onglet)).apres.sessionStorage).toBe(1);
  await quitterLaCoquille(onglet);
  expect((await rouvrirDansCetOnglet(onglet)).lu.sessionStorage, "même coffre, même onglet").toBe(
    1,
  );

  await changerDeCoffreAilleurs(context, origine, onglet);
  const constatB = await rouvrirDansCetOnglet(onglet);
  expect(constatB.application).toBe("app-b");
  // Ce que B a gardé pour tous les onglets reste là : seule la session de cet onglet est partie.
  expect(constatB.lu).toMatchObject({ localStorage: 1, indexedDB: 1, sessionStorage: 0 });
  await quitterLaCoquille(onglet);
  expect((await rouvrirDansCetOnglet(onglet)).lu.sessionStorage, "B garde la sienne").toBe(1);
});

test("un onglet DUPLIQUÉ emporte la session de A, et ne la rend pas à B", async ({
  context,
  browserName,
}) => {
  const origine = await hebergeur(context);
  const onglet = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(onglet);
  await quitterLaCoquille(onglet);
  const ouverte = context.waitForEvent("page");
  await onglet.evaluate((adresse) => void window.open(adresse), onglet.url());
  const double = await ouverte;
  await double.waitForLoadState();
  await onglet.close();
  const session = () => sessionStorage.length;
  // Chromium copie aussi la session des cadres ; Firefox, par cette voie, non : la copie y arrive vide.
  expect(
    await lireDansUnCadre(double, `${CHEMIN_SECRET}contrat-du-vidage.mjs`, session),
    "témoin : ce que la copie porte de la session de A",
  ).toBe(browserName === "chromium" ? 1 : 0);

  await changerDeCoffreAilleurs(context, origine, double);
  expect((await rouvrirDansCetOnglet(double)).lu).toMatchObject({
    localStorage: 1,
    sessionStorage: 0,
  });
});

test("effacement de la session MANQUÉ : aucune application ne s'affiche, et un nouvel onglet marche", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  const onglet = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(onglet);
  await changerDeCoffreAilleurs(context, origine, onglet);
  // Dans cet onglet seulement, le navigateur n'efface plus.
  await onglet.addInitScript((adresse) => {
    if (location.origin === adresse) Storage.prototype.clear = () => {};
  }, APP_ORIGIN);
  await onglet.goto(`${SHELL_ORIGIN}/index.html?vue=complete`, { waitUntil: "commit" });
  const cadre = onglet.frameLocator("#document-applicatif");
  await expect(cadre.getByRole("alert")).toContainText(
    "Fermez cet onglet, puis rouvrez votre coffre dans un nouvel onglet",
    { timeout: DELAI },
  );
  await deverrouiller(onglet);
  await demarrer(onglet);
  await expect(cadre.locator("#application-servie")).toHaveCount(0);
  expect((await releve(onglet)).portOctroye).toBe(false);
  expect(await workerDeConfiance(onglet).evaluate(() => globalThis.constats.length)).toBe(0);
  await onglet.close();

  const nouveau = await rouvrir(context);
  expect((await ouvrirLApplication(nouveau)).lu).toMatchObject({
    localStorage: 1,
    sessionStorage: 0,
  });
});

test("tant que le cadre de A est affiché dans un onglet, B ne naît pas dans un autre", async ({
  context,
}) => {
  await hebergeur(context);
  await laisserDesBrouillons(context);
  const premier = await creerUnCoffre(context, "app-a");
  await ouvrirLApplication(premier);
  await premier.reload();
  const servie = premier.frameLocator("#document-applicatif").locator("#application-servie");
  await expect(servie).toHaveCount(1, { timeout: DELAI });
  await effacerLeCoffre(context);

  const autre = await charger(context);
  await autre.fill("#saisie-phrase", PHRASE);
  await autre.click("#ouvrir-par-phrase");
  await expect(autre.locator("#parcours-refus")).toContainText("Fermez les autres onglets", {
    timeout: DELAI,
  });
  expect(await fichiersDuCoffre(autre)).toEqual([]);
});

/** Un AUTRE site : un lien vers la réponse qui efface, puis un cadre et une image qui la demandent. */
async function visiterUnSiteHostile(contexte) {
  const site = "http://127.0.0.2:4175/autre-site.html";
  const cible = `${APP_ORIGIN}/cadre/vider.txt`;
  const servies = [];
  const noter = (requete) => {
    if (requete.url() !== cible) return;
    const imbriquee = requete.isNavigationRequest() && requete.frame().parentFrame() !== null;
    servies.push(imbriquee ? "cadre" : requete.resourceType());
  };
  contexte.on("response", (reponse) => noter(reponse.request()));
  // Chromium jette ce texte demandé comme image APRÈS l'avoir reçu : ce refus-là, et lui seul, vaut réponse.
  contexte.on("requestfailed", (requete) => {
    if (requete.failure().errorText === "net::ERR_BLOCKED_BY_ORB") noter(requete);
  });
  await contexte.route(site, (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><title>autre</title><a href="${cible}">lien</a>
        <iframe src="${cible}"></iframe><img src="${cible}" alt="">`,
    }),
  );
  const page = await contexte.newPage();
  await page.goto(site);
  await expect.poll(() => servies.toSorted(), { timeout: DELAI }).toEqual(["cadre", "image"]);
  await page.getByRole("link").click();
  await page.waitForURL(cible);
  await page.close();
  expect(servies, "le lien, le cadre et l'image ont atteint la réponse qui efface").toContain(
    "document",
  );
}

test("un LIEN et un cadre d'un autre site n'effacent ni les brouillons, ni le coffre, ni la réserve", async ({
  context,
}) => {
  await hebergeur(context);
  const premiere = await creerUnCoffre(context, "app-a");
  const { apres } = await ouvrirLApplication(premiere);
  expect(apres).toMatchObject({ localStorage: 1, indexedDB: 1, caches: 1, opfs: 1, cookies: 1 });
  await premiere.close();

  /** Tout ce que garde l'adresse de la coquille : volume, enveloppes des codes, réserve, caches. */
  const coquille = await context.newPage();
  await coquille.goto(`${SHELL_ORIGIN}/src/coquille/contrat-du-vidage.mjs`);
  const garde = () =>
    coquille.evaluate(async () => {
      const fichiers = {};
      const parcourir = async (dossier, prefixe) => {
        for await (const [nom, entree] of dossier.entries()) {
          if (entree.kind === "directory") await parcourir(entree, `${prefixe}${nom}/`);
          else {
            const octets = await (await entree.getFile()).arrayBuffer();
            const somme = new Uint8Array(await crypto.subtle.digest("SHA-256", octets));
            fichiers[`${prefixe}${nom}`] = `${octets.byteLength}:${somme.join()}`;
          }
        }
      };
      await parcourir(await navigator.storage.getDirectory(), "");
      return { fichiers, caches: await caches.keys(), cles: Object.entries(localStorage) };
    });
  await coquille.evaluate(async () => {
    await (await caches.open("reserve-d-epreuve")).put("/r", new Response("octets"));
    localStorage.setItem("temoin", "coquille");
  });
  const avant = await garde();
  expect(Object.keys(avant.fichiers).some((nom) => nom.includes("coquille.cles"))).toBe(true);

  await visiterUnSiteHostile(context);

  expect(await garde()).toEqual(avant);
  await coquille.close();
  const rouverte = await rouvrir(context);
  expect((await ouvrirLApplication(rouverte)).lu).toMatchObject({
    localStorage: 1,
    indexedDB: 1,
    caches: 1,
    opfs: 1,
    cookies: 1,
  });
});

test("sans coffre, une VISITE n'encadre rien et n'efface rien ; le cadre naît avec le coffre", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  await laisserDesBrouillons(context);
  const avant = origine.effacements;
  const page = await charger(context);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(origine.effacements).toBe(avant);

  await page.fill("#saisie-phrase", "court");
  await page.click("#ouvrir-par-phrase");
  await expect(page.locator("#parcours-refus")).not.toBeEmpty();
  expect(origine.effacements, "une phrase trop courte ne fait rien vider").toBe(avant);

  await deverrouiller(page);
  await expect(page.locator("#document-applicatif")).toHaveCount(1);
  expect(origine.effacements).toBe(avant + 1);
});

test("un onglet OUBLIÉ sur l'accueil n'empêche pas de créer, et n'efface plus rien ensuite", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  await laisserDesBrouillons(context);
  const oublie = await charger(context);
  const page = await creerUnCoffre(context, "app-a");
  expect((await ouvrirLApplication(page)).lu).toEqual(VIDE);

  // L'onglet oublié croit encore la place libre. Ses deux restaurations sont refusées : rien n'est perdu.
  const avant = origine.effacements;
  const fichier = await sauvegardeDuCoffre();
  expect(await restaurer(oublie, fichier)).toMatch(/^portabilite:restauration-refusee/);
  const autre = await charger(context);
  expect(await restaurer(autre, fichier)).toMatch(/^portabilite:restauration-refusee/);
  expect(origine.effacements, "une place prise ne fait rien vider").toBe(avant);
  // Deux coffres ouverts ne se partagent pas l'adresse (CADRE_COURTIERS_MULTIPLES) : les autres se ferment.
  await oublie.close();
  await autre.close();
  await page.close();
  const rouverte = await rouvrir(context);
  expect((await ouvrirLApplication(rouverte)).lu).toMatchObject({ localStorage: 1, indexedDB: 1 });
});

test("vidage MANQUÉ à la création : aucun coffre à moitié créé, et un nouvel essai marche", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  await laisserDesBrouillons(context);
  origine.effacementServi = false;
  const page = await charger(context);
  await page.fill("#saisie-phrase", PHRASE);
  await page.click("#ouvrir-par-phrase");
  const refus = page.locator("#parcours-refus");
  await expect(refus).toContainText("Votre coffre n'a pas été créé", { timeout: DELAI });
  await expect(refus).toContainText("le site de RailsBox Vault n'a pas envoyé la réponse attendue");
  await expect(refus).not.toContainText(/application|onglet|navigateur/u);
  expect((await releve(page)).vidageManque.motif).toBe("effacement-refuse");
  expect((await releve(page)).refusDeRequete[C.effacementNonServi]).toBe(1);
  expect(await fichiersDuCoffre(page)).toEqual([]);
  await expect(page.locator("iframe"), "aucun cadre, ni de l'application ni du vidage").toHaveCount(
    0,
  );

  origine.effacementServi = true;
  await poserLeManifeste(page, "app-a", () => deverrouiller(page));
  expect((await ouvrirLApplication(page)).lu).toEqual(VIDE);
});

test("RESTAURER : un fichier abîmé ne vide rien, un vidage manqué n'écrit rien, puis tout marche", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  await laisserDesBrouillons(context);
  origine.application = APPLICATION_SAUVEGARDEE;
  const avant = origine.effacements;
  const page = await charger(context);
  await expect(page.locator('[data-bloc="restauration"]')).toContainText(
    "efface les brouillons que l'application n'a pas encore enregistrés",
  );
  const fichier = await sauvegardeDuCoffre();
  const abime = { ...fichier, buffer: fichier.buffer.subarray(0, fichier.buffer.length - 512) };
  expect(await restaurer(page, abime)).toMatch(/^portabilite:restauration-refusee/);
  expect(origine.effacements, "un fichier abîmé ne fait rien vider").toBe(avant);

  origine.effacementServi = false;
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  expect(await restaurer(page, fichier)).toBe(
    `portabilite:restauration-refusee:${C.effacementNonServi}`,
  );
  expect(await fichiersDuCoffre(page)).toEqual([]);

  origine.effacementServi = true;
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-coquille", "prete", { timeout: DELAI });
  expect(await restaurer(page, fichier)).toMatch(/^portabilite:restauree/);
  await expect(page.locator("#document-applicatif")).toHaveCount(1);
  expect(typeof (await releve(page)).mesures.vidageMs).toBe("number");
});

/** Le stockage ne répond pas au chargement, puis répond : la page a déjà créé son cadre, comme avant. */
async function ouvrirMuetPuisRevenu(context) {
  const stockage = { rejeter: true };
  await poserLeRejetDansLeWorker(context, stockage);
  const page = await context.newPage();
  await page.goto(`${SHELL_ORIGIN}/index.html`, { waitUntil: "commit" });
  await expect(page.locator("#document-applicatif")).toHaveCount(1, { timeout: DELAI });
  stockage.rejeter = false;
  await bouton(page, "Réessayer").click();
  return page;
}

const bouton = (page, nom) => page.getByRole("button", { name: nom, exact: true });

test("stockage MUET puis revenu : CRÉER est refusé sans vidage, et la page dit de recharger", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  const page = await ouvrirMuetPuisRevenu(context);
  await bouton(page, "Commencer").click();
  await page.getByLabel("Votre phrase", { exact: true }).fill(PHRASE);
  await bouton(page, "Créer mon coffre").click();
  await expect(page.getByRole("alert")).toContainText("rechargez cette page", { timeout: DELAI });
  expect((await releve(page)).vidageManque.motif).toBe("cadre-present");
  expect(await fichiersDuCoffre(page)).toEqual([]);
  expect(origine.effacements).toBe(0);
});

test("stockage MUET puis revenu : RESTAURER est refusé sans vidage ; rechargée, la page vide et restaure", async ({
  context,
}) => {
  const origine = await hebergeur(context);
  origine.application = APPLICATION_SAUVEGARDEE;
  const page = await ouvrirMuetPuisRevenu(context);
  await bouton(page, "J'ai déjà une sauvegarde").click();
  const fichier = await sauvegardeDuCoffre();
  expect(await restaurer(page, fichier)).toBe(
    `portabilite:restauration-refusee:${C.stockageApplicatifNonVide}`,
  );
  await expect(page.getByRole("alert")).toContainText("rechargez cette page");
  expect(await fichiersDuCoffre(page)).toEqual([]);
  expect(origine.effacements).toBe(0);

  await page.reload();
  expect(await restaurer(page, fichier)).toMatch(/^portabilite:restauree/);
  expect(origine.effacements).toBe(1);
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

  // Un autre site mène à la réponse qui efface : ce que garde le cadre de la coquille y survit.
  const depose = await dansUnCadre(compter);
  await visiterUnSiteHostile(durable ?? context);
  expect(await dansUnCadre(compter), "un lien extérieur n'efface rien").toEqual(depose);

  const rendu = await page.evaluate(async (origineApplicative) => {
    const { viderLAdresseApplicative } = await import("/coquille/vidage-applicatif.mjs");
    const naitre = async () => true;
    return viderLAdresseApplicative({ origineApplicative, emplacement: document.body, naitre });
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
