// L'APPLICATION NE DÉMARRE AUCUN WORKER PARTAGÉ (#616, ADR 0068) — sur les TROIS moteurs.
//
// Le courtier et le Service Worker du cadre sont ceux du produit. La coquille est simulée
// (`coquille-simulee.mjs`, #341) et tient le rôle du guest : seuls le document et le script qu'elle rend
// sont remplacés ici. Le script rendu sait vivre en Worker dédié ET en Worker partagé : le dédié est le
// TÉMOIN. Sans lui, un script introuvable ressemblerait à un refus.
//
// Le refus se lit À SA SOURCE, dans le Service Worker. Chromium lui présente toujours la demande et reçoit
// toujours son refus, mais il perd parfois l'événement `error` dû à la page (2 fois sur 60, navigateur neuf
// compris) : « sans-reponse » n'est admis que là, et seulement à côté du refus constaté.

import { expect, test } from "../support/test.mjs";

import { CODES_DU_ROUTAGE } from "../../src/coquille/routage-du-cadre.mjs";
import { APP_ORIGIN, SHELL_ORIGIN } from "../../src/spike/origin-topology.mjs";

const DELAI = 60_000;
/** L'adresse du Service Worker qui porte le refus. Écrite en clair : la changer est une décision. */
const SERVICE_WORKER_A_JOUR = `${APP_ORIGIN}/service-worker-du-cadre.mjs?gardes=2`;

const SCRIPT_DU_WORKER = `
  if ("onconnect" in self) self.onconnect = (event) => event.ports[0].postMessage("demarre");
  else postMessage("demarre");
`;

const PAGE_DE_L_APPLICATION = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<title>application d'épreuve</title></head><body><pre id="constat"></pre><script type="module">
  const essayer = (creer) => new Promise((rendre) => {
    setTimeout(() => rendre("sans-reponse"), 10000);
    try {
      const worker = creer();
      const source = worker.port ?? worker;
      worker.onerror = () => rendre("refuse");
      source.onmessage = ({ data }) => rendre(data);
    } catch { rendre("refuse"); }
  });
  const local = URL.createObjectURL(new Blob([${JSON.stringify(SCRIPT_DU_WORKER)}], { type: "text/javascript" }));
  const chemin = "/sorties-du-cadre.mjs";
  // L'épreuve observe d'abord le Service Worker, puis donne le départ.
  await new Promise((rendre) => {
    globalThis.commencer = rendre;
    document.documentElement.dataset.pret = "oui";
  });
  document.querySelector("#constat").textContent = JSON.stringify({
    dedie: await essayer(() => new Worker(chemin)),
    partage: await essayer(() => new SharedWorker(chemin)),
    partageBlob: await essayer(() => new SharedWorker(local)),
    controleur: navigator.serviceWorker.controller?.scriptURL,
  });
</script></body></html>`;

/** Ouvre l'application d'épreuve dans le cadre, sans rien en attendre. */
async function ouvrir(page) {
  await page.route(`${SHELL_ORIGIN}/coquille-epreuve/sorties-hostiles.html`, (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: PAGE_DE_L_APPLICATION }),
  );
  await page.route(`${SHELL_ORIGIN}/coquille-epreuve/sorties-du-cadre.mjs`, (route) =>
    route.fulfill({ contentType: "text/javascript", body: SCRIPT_DU_WORKER }),
  );
  await page.goto(`${SHELL_ORIGIN}/coquille-epreuve/coquille-simulee.html?mode=relais`);
}

const applicationDe = (page) =>
  page.frameLocator("#document-applicatif").frameLocator("#application-servie");
const alerteDe = (page) => page.frameLocator("#document-applicatif").getByRole("alert");

/**
 * Note, dans le Service Worker qui contrôle l'application, ce qu'il RÉPOND à chaque demande de Worker partagé.
 * Rien ne change dans sa réponse. Playwright n'atteint les Service Workers que sous Chromium : `null` ailleurs.
 */
async function observerLesRefus(page) {
  if (page.context().browser().browserType().name() !== "chromium") return null;
  const controleur = await applicationDe(page)
    .locator("html")
    .evaluate(() => navigator.serviceWorker.controller.scriptURL);
  const serviceWorker = page
    .context()
    .serviceWorkers()
    .find((candidat) => candidat.url() === controleur);
  await serviceWorker.evaluate(() => {
    self.reponsesAuxPartages = [];
    if (self.respondWithDOrigine) return;
    self.respondWithDOrigine = self.FetchEvent.prototype.respondWith;
    self.FetchEvent.prototype.respondWith = function (reponse) {
      if (this.request.destination === "sharedworker") {
        const noter = async (rendue) => `${rendue.status} ${await rendue.clone().text()}`;
        self.reponsesAuxPartages.push(Promise.resolve(reponse).then(noter));
      }
      return self.respondWithDOrigine.call(this, reponse);
    };
  });
  return () => serviceWorker.evaluate(() => Promise.all(self.reponsesAuxPartages));
}

/** Ce que l'application ouverte dans cet onglet a constaté, et ce que le Service Worker a répondu. */
async function constatDe(page) {
  const application = applicationDe(page);
  await expect(application.locator("html")).toHaveAttribute("data-pret", "oui", { timeout: DELAI });
  const reponses = await observerLesRefus(page);
  await application.locator("html").evaluate(() => globalThis.commencer());
  const constat = application.locator("#constat");
  await expect(constat).not.toBeEmpty({ timeout: DELAI });
  return { ...JSON.parse(await constat.textContent()), reponses: (await reponses?.()) ?? null };
}

/** Ouvre l'application d'épreuve, et rend ce qu'elle a constaté. */
async function constater(page) {
  await ouvrir(page);
  return constatDe(page);
}

const ATTENDU = {
  dedie: "demarre",
  partage: "refuse",
  partageBlob: "refuse",
  controleur: SERVICE_WORKER_A_JOUR,
};

/** Le Worker partagé n'a pas démarré, parce que le Service Worker l'a refusé ; celui d'un blob, parce que la CSP. */
function verifierLeRefus({ reponses, ...constat }) {
  if (reponses === null) return expect(constat).toEqual(ATTENDU);
  // Une demande, un refus NOMMÉ : sans la garde, la réponse serait le script, même si la page ne dit rien.
  expect(reponses).toEqual([expect.stringMatching(`^504 .*${CODES_DU_ROUTAGE.workerPartage}`)]);
  expect(constat.partage).toMatch(/^(refuse|sans-reponse)$/);
  expect({ ...constat, partage: "refuse" }).toEqual(ATTENDU);
}

test("un Worker partagé est refusé dans le cadre, par son adresse comme par un blob ; le dédié marche", async ({
  page,
}) => {
  verifierLeRefus(await constater(page));
});

/** L'onglet d'AVANT la mise à jour : son courtier inscrit et attend l'ancienne adresse. */
async function avecLAncienCourtier(page) {
  await page.route(`${APP_ORIGIN}/cadre/contrat-du-cadre.mjs`, async (route) => {
    const reponse = await route.fetch();
    const ancien = (await reponse.text()).replace("mjs?gardes=2", "mjs");
    await route.fulfill({ response: reponse, body: ancien });
  });
}

test("un navigateur tenu par l'ANCIEN Service Worker n'ouvre l'application que sous le nouveau", async ({
  context,
}) => {
  const avant = await context.newPage();
  await avecLAncienCourtier(avant);
  expect((await constater(avant)).controleur).toBe(`${APP_ORIGIN}/service-worker-du-cadre.mjs`);
  await avant.close();
  verifierLeRefus(await constater(await context.newPage()));
});

test("une inscription du Service Worker qui n'aboutit pas se dit au bout de 60 secondes", async ({
  page,
}) => {
  await page.clock.install();
  // Le script du Service Worker ne répond jamais : le navigateur laisse l'inscription en suspens.
  await page.addInitScript(() => {
    ServiceWorkerContainer.prototype.register = () => {
      document.documentElement.dataset.inscription = "demandee";
      return new Promise(() => {});
    };
  });
  await ouvrir(page);
  await expect(page.frameLocator("#document-applicatif").locator("html")).toHaveAttribute(
    "data-inscription",
    "demandee",
  );
  await page.clock.runFor(59_000);
  await expect(alerteDe(page)).toHaveCount(0);
  await page.clock.runFor(2_000);
  await expect(alerteDe(page)).toContainText("n’a pas pu démarrer");
});

test("le script du Service Worker est injoignable : la personne lit quoi faire, et rien ne s'ouvre", async ({
  page,
}) => {
  await page.addInitScript(() => {
    ServiceWorkerContainer.prototype.register = () =>
      Promise.reject(new TypeError("script injoignable"));
  });
  await ouvrir(page);
  await expect(alerteDe(page)).toContainText("Rechargez le coffre pour réessayer");
  await expect(
    page.frameLocator("#document-applicatif").locator("#application-servie"),
  ).toHaveCount(0);
});

test("la mise à jour ne coupe JAMAIS l'application ouverte dans un autre onglet", async ({
  context,
}) => {
  // A est l'onglet d'AVANT.
  const a = await context.newPage();
  await avecLAncienCourtier(a);
  expect((await constater(a)).controleur).toBe(`${APP_ORIGIN}/service-worker-du-cadre.mjs`);
  const servie = () =>
    applicationDe(a)
      .locator("body")
      .evaluate(async () => (await fetch("/sorties-du-cadre.mjs")).status);
  expect(await servie()).toBe(200);
  await applicationDe(a)
    .locator("body")
    .evaluate((corps) => corps.append(Object.assign(document.createElement("input"), { id: "s" })));
  await applicationDe(a).locator("#s").fill("travail en cours");

  // B arrive avec le nouveau code : il dit quoi faire, et A continue.
  const b = await context.newPage();
  await ouvrir(b);
  // Souple : l'échec d'origine montre ainsi AUSSI que A tombe à 504.
  await expect.soft(alerteDe(b)).toContainText("Fermez l’autre onglet", { timeout: 10_000 });
  expect.soft(await servie(), "A a perdu son service").toBe(200);
  await expect(b.frameLocator("#document-applicatif").locator("#application-servie")).toHaveCount(
    0,
  );
  await b.reload();
  await expect(alerteDe(b)).toContainText("Fermez l’autre onglet", { timeout: 10_000 });
  expect(await servie()).toBe(200);
  await expect(applicationDe(a).locator("#s")).toHaveValue("travail en cours");

  // A fermé, B rechargé : l'application s'ouvre, sous le nouveau.
  await a.close();
  await b.reload();
  verifierLeRefus(await constatDe(b));
});
