// Les EN-TÊTES rejoués par le SW et les DEUX ORIGINES (#299, ADR 0048 §§ 3 et 12), trois moteurs.
// Critères 9 (égalité chemin par chemin, CSP effective) et 11 (deux origines sans canal, requête
// inter-origine du propre client refusée).

import { expect, test } from "@playwright/test";

import {
  Origine,
  attendreLeTelechargementAnticipe,
  entetesDeProduction,
  fabriquerGeneration,
  jusqua,
  ouvrirUnNavigateur,
  portDe,
  visiter,
} from "./support-reserve.mjs";

let origine;
let autre;
let navigateur;
test.beforeEach(async ({ browserName }) => {
  origine = new Origine({ port: portDe(browserName, 4) });
  autre = new Origine({ port: portDe(browserName, 4) + 1, hote: "localhost" });
  for (const o of [origine, autre]) o.publier(fabriquerGeneration({ sequence: 1 }));
  await origine.demarrer();
  await autre.demarrer();
});
test.afterEach(async () => {
  await navigateur?.fermer();
  navigateur = null;
  await origine.arreter();
  await autre.arreter();
});

const normaliser = (entetes) =>
  Object.fromEntries(Object.entries(entetes).map(([nom, valeur]) => [nom.toLowerCase(), valeur]));

// Nombre de recontrôles GET /sw-coquille.mjs (`serviceworker`) attendus sur une première visite :
// inscription initiale + `update()` du portail + recontrôle asynchrone du navigateur après
// navigation (~0,5 à 1,3 s après la visite sous Chromium et Firefox, déjà achevé sous WebKit).
const RECONTROLES_SW_ATTENDUS = { chromium: 3, firefox: 4, webkit: 3 };

const estUnRecontroleDuSW = (requete) =>
  requete.methode === "GET" &&
  requete.chemin === "/sw-coquille.mjs" &&
  requete.destination === "serviceworker";

/**
 * Attend que le recontrôle asynchrone du script du Service Worker planifié par le navigateur ait
 * atteint l'origine (#492), afin de vider le journal ensuite et de conserver `toEqual([])` sans
 * aucun filtre pendant la mesure de la violation CSP. Échoue clairement si la borne est dépassée.
 */
async function attendreLeRecontroleDuSW(
  source,
  moteur,
  { attendus = RECONTROLES_SW_ATTENDUS[moteur], delaiMs = 5_000 } = {},
) {
  const atteint = await jusqua(() => source.requetes(estUnRecontroleDuSW).length >= attendus, {
    delaiMs,
    pasMs: 25,
  });
  if (!atteint) {
    const vus = source.requetes(estUnRecontroleDuSW).length;
    throw new Error(
      `recontrôle du Service Worker incomplet sous ${moteur} : ${vus}/${attendus} reçu(s) en ${delaiMs} ms`,
    );
  }
}

const provoquerViolationScriptInline = (page) =>
  page.evaluate(
    () =>
      new Promise((resoudre) => {
        document.addEventListener(
          "securitypolicyviolation",
          (e) => resoudre({ violation: e.violatedDirective }),
          { once: true },
        );
        window.__inline = false;
        const balise = document.createElement("script");
        balise.textContent = "window.__inline = true;";
        document.head.append(balise);
        setTimeout(() => resoudre({ violation: null, execute: window.__inline }), 1500);
      }),
  );

test("ÉGALITÉ des en-têtes : ce que le SW sert est, chemin par chemin, ce que le serveur de production sert (critère 9)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  const chemins = [
    "/index.html",
    "/",
    "/main.mjs",
    "/runtime-worker.mjs",
    "/coquille/parcours.css",
    "/vendor/argon2/argon2.wasm",
    "/favicon.ico",
  ];
  for (const chemin of chemins) {
    const vus = await page.evaluate(async (c) => {
      const reponse = await fetch(c);
      return { statut: reponse.status, entetes: Object.fromEntries(reponse.headers) };
    }, chemin);
    expect(vus.statut, chemin).toBe(200);
    const attendus = normaliser(entetesDeProduction(chemin === "/" ? "/index.html" : chemin));
    expect(
      Object.keys(attendus).length,
      `${chemin} porte des en-têtes de production`,
    ).toBeGreaterThan(0);
    for (const [nom, valeur] of Object.entries(attendus)) {
      expect(vus.entetes[nom], `${chemin} · ${nom}`).toBe(valeur);
    }
  }
  const page_ = await page.evaluate(async () =>
    Object.fromEntries((await fetch("/index.html")).headers),
  );
  for (const nom of [
    "content-security-policy",
    "cross-origin-opener-policy",
    "x-frame-options",
    "referrer-policy",
    "permissions-policy",
  ]) {
    expect(page_[nom], `la page porte ${nom}`).toBeTruthy();
  }
});

test("CSP EFFECTIVE sous le SW : un script inline est REFUSÉ et la violation est émise — sans une requête réseau (critère 9)", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  // La VISITE réussie lance le téléchargement anticipé (#348), qui lit le descripteur public — exclu
  // de la réserve par l'ADR 0048 (ADR 0053, Conséquences), puis le navigateur planifie un recontrôle
  // asynchrone du script du Service Worker (#492). Ce qui est mesuré ici est ce que la VIOLATION fait
  // partir : on attend la fin de ces deux étapes avant de vider le journal, puis on exige `toEqual([])`
  // sans aucun filtre.
  await attendreLeTelechargementAnticipe(page);
  await attendreLeRecontroleDuSW(origine, browserName);
  origine.vider();
  const issue = await provoquerViolationScriptInline(page);
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([]);
});

test("CSP EFFECTIVE sous le SW (ordre forcé #492) : un recontrôle planifié avant la mesure est attendu avant origine.vider()", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await attendreLeTelechargementAnticipe(page);
  await attendreLeRecontroleDuSW(origine, browserName);
  const avant = origine.requetes(estUnRecontroleDuSW).length;
  const recontrolePlanifie = page.evaluate(async () => {
    await new Promise((resoudre) => setTimeout(resoudre, 50));
    const inscription = await navigator.serviceWorker.getRegistration("/");
    await inscription.update();
  });
  await attendreLeRecontroleDuSW(origine, browserName, { attendus: avant + 1 });
  await recontrolePlanifie;
  origine.vider();
  const issue = await provoquerViolationScriptInline(page);
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([]);
});

test("CSP EFFECTIVE sous le SW (témoin négatif #492) : registration.update() déclenché par la violation fait échouer la mesure", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await attendreLeTelechargementAnticipe(page);
  await attendreLeRecontroleDuSW(origine, browserName);
  origine.vider();
  const issue = await page.evaluate(
    () =>
      new Promise((resoudre) => {
        document.addEventListener(
          "securitypolicyviolation",
          (e) => {
            navigator.serviceWorker
              .getRegistration("/")
              .then((inscription) => inscription.update())
              .catch(() => {})
              .finally(() => resoudre({ violation: e.violatedDirective }));
          },
          { once: true },
        );
        window.__inline = false;
        const balise = document.createElement("script");
        balise.textContent = "window.__inline = true;";
        document.head.append(balise);
        setTimeout(() => resoudre({ violation: null, execute: window.__inline }), 1500);
      }),
  );
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([
    expect.objectContaining({
      methode: "GET",
      chemin: "/sw-coquille.mjs",
      destination: "serviceworker",
    }),
  ]);
});

test("CSP EFFECTIVE sous le SW (témoin négatif #492) : une requête réseau réelle déclenchée par la violation fait échouer la mesure", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await attendreLeTelechargementAnticipe(page);
  await attendreLeRecontroleDuSW(origine, browserName);
  origine.vider();
  const issue = await page.evaluate(
    () =>
      new Promise((resoudre) => {
        document.addEventListener(
          "securitypolicyviolation",
          (e) => {
            fetch("/artifacts/temoin-violation-csp")
              .catch(() => {})
              .finally(() => resoudre({ violation: e.violatedDirective }));
          },
          { once: true },
        );
        window.__inline = false;
        const balise = document.createElement("script");
        balise.textContent = "window.__inline = true;";
        document.head.append(balise);
        setTimeout(() => resoudre({ violation: null, execute: window.__inline }), 1500);
      }),
  );
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([
    expect.objectContaining({
      methode: "GET",
      chemin: "/artifacts/temoin-violation-csp",
    }),
  ]);
});

test("DEUX ORIGINES (sens coquille → application) : la requête inter-origine du propre client du SW est REFUSÉE et l'autre origine reçoit ZÉRO requête (critère 11)", async ({
  browserName,
}) => {
  // Une page de la réserve SANS CSP : la CSP (`connect-src 'self'`) est la première barrière, le SW la seconde.
  origine.publier(
    fabriquerGeneration({
      sequence: 1,
      surcharges: { "/sans-csp.html": "<!doctype html><title>sans csp</title><p>x</p>" },
      sansEntete: { "/sans-csp.html": ["Content-Security-Policy"] },
    }),
  );
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await page.goto(`${origine.origine}/sans-csp.html`);
  expect(
    await page.evaluate(() => !!navigator.serviceWorker.controller),
    "la page est contrôlée",
  ).toBe(true);
  autre.vider();
  const issue = await page.evaluate(async (cible) => {
    const sortie = {};
    try {
      const reponse = await fetch(`${cible}/index.html`, { mode: "no-cors" });
      sortie.fetch = [reponse.type, reponse.status];
    } catch (erreur) {
      sortie.fetch = "echec:" + erreur.name;
    }
    try {
      const travailleur = new Worker(`${cible}/main.mjs`, { type: "module" });
      sortie.worker = await new Promise((resoudre) => {
        travailleur.onerror = () => resoudre("refuse");
        setTimeout(() => resoudre("sans-reponse"), 2000);
      });
    } catch (erreur) {
      sortie.worker = "echec:" + erreur.name;
    }
    return sortie;
  }, autre.origine);
  expect(JSON.stringify(issue.fetch)).not.toContain("200");
  expect(autre.requetes(), "l'autre origine ne reçoit RIEN").toEqual([]);
});
