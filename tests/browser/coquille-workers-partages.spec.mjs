// L'APPLICATION NE DÉMARRE AUCUN WORKER PARTAGÉ (#616, ADR 0068) — sur les TROIS moteurs.
//
// Le courtier et le Service Worker du cadre sont ceux du produit. La coquille est simulée
// (`coquille-simulee.mjs`, #341) et tient le rôle du guest : seuls le document et le script qu'elle rend
// sont remplacés ici. Le script rendu sait vivre en Worker dédié ET en Worker partagé : le dédié est le
// TÉMOIN. Sans lui, un script introuvable ressemblerait à un refus.

import { expect, test } from "../support/test.mjs";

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
  document.querySelector("#constat").textContent = JSON.stringify({
    dedie: await essayer(() => new Worker(chemin)),
    partage: await essayer(() => new SharedWorker(chemin)),
    partageBlob: await essayer(() => new SharedWorker(local)),
    controleur: navigator.serviceWorker.controller?.scriptURL,
  });
</script></body></html>`;

/** Ouvre l'application d'épreuve dans le cadre, et rend ce qu'elle a constaté. */
async function constater(page) {
  await page.route(`${SHELL_ORIGIN}/coquille-epreuve/sorties-hostiles.html`, (route) =>
    route.fulfill({ contentType: "text/html; charset=utf-8", body: PAGE_DE_L_APPLICATION }),
  );
  await page.route(`${SHELL_ORIGIN}/coquille-epreuve/sorties-du-cadre.mjs`, (route) =>
    route.fulfill({ contentType: "text/javascript", body: SCRIPT_DU_WORKER }),
  );
  await page.goto(`${SHELL_ORIGIN}/coquille-epreuve/coquille-simulee.html?mode=relais`);
  const constat = page
    .frameLocator("#document-applicatif")
    .frameLocator("#application-servie")
    .locator("#constat");
  await expect(constat).not.toBeEmpty({ timeout: DELAI });
  return JSON.parse(await constat.textContent());
}

const ATTENDU = {
  dedie: "demarre",
  partage: "refuse",
  partageBlob: "refuse",
  controleur: SERVICE_WORKER_A_JOUR,
};

test("un Worker partagé est refusé dans le cadre, par son adresse comme par un blob ; le dédié marche", async ({
  page,
}) => {
  expect(await constater(page)).toEqual(ATTENDU);
});

test("un navigateur tenu par l'ANCIEN Service Worker n'ouvre l'application que sous le nouveau", async ({
  page,
}) => {
  await constater(page);
  const courtier = await (
    await page.locator("#document-applicatif").elementHandle()
  ).contentFrame();
  // L'ancienne adresse reprend la main, comme dans un profil d'avant ce changement.
  const ancien = await courtier.evaluate(async () => {
    const adresse = "/service-worker-du-cadre.mjs";
    const tenu = () => navigator.serviceWorker.controller?.scriptURL.endsWith(adresse);
    const pris = new Promise((suite) => {
      const juger = () => tenu() && suite();
      navigator.serviceWorker.addEventListener("controllerchange", juger);
      juger();
    });
    await navigator.serviceWorker.register(adresse, { type: "module", scope: "/" });
    await pris;
    return navigator.serviceWorker.controller.scriptURL;
  });
  expect(ancien).toBe(`${APP_ORIGIN}/service-worker-du-cadre.mjs`);
  expect(await constater(page)).toEqual(ATTENDU);
});
