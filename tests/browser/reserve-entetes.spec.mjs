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

const estUnRecontroleDuSW = (requete) =>
  requete.methode === "GET" &&
  requete.chemin === "/sw-coquille.mjs" &&
  requete.destination === "serviceworker";

// Estimation tirée des relevés pour rendre le faux rouge rare (sans garantir qu'aucun recontrôle
// ne surviendra plus tard) : sur 5 passages à vide par moteur, le recontrôle post-visite a atteint
// jusqu'à 1 329 ms sous Chromium (803 ms sous Firefox) ; sur 30 passages sous charge par moteur,
// jusqu'à 811 ms sous Chromium (771 ms sous Firefox), 0 sous WebKit, puis 0 requête sur 2 s (90/90).
const CALME_RECONTROLE_SW_MS = 1_500;
const BORNE_CALME_SW_MS = 5_000;
// Fenêtre d'observation fixe après l'événement `securitypolicyviolation` : 1 500 ms couvrent aussi
// le délai interne de 1 s de Firefox sur `registration.update()` (~1 100 ms mesurés), afin qu'une
// requête ou un recontrôle déclenché par la violation atteigne l'origine avant la lecture du journal.
const FENETRE_MESURE_CSP_MS = 1_500;

/**
 * Attend un calme de `calmeMs` consécutives sans nouveau recontrôle du script du Service Worker
 * (`GET /sw-coquille.mjs`, destination `serviceworker`) sur l'origine (#492). C'est une attente
 * préalable estimée d'après les relevés pour réduire les faux rouges avant `origine.vider()` et
 * conserver `toEqual([])` sans filtre. Échoue clairement si la borne est dépassée.
 */
async function attendreCalmeDesRecontrolesDuSW(
  source,
  moteur,
  { calmeMs = CALME_RECONTROLE_SW_MS, delaiMs = BORNE_CALME_SW_MS } = {},
) {
  let dernierCompte = source.requetes(estUnRecontroleDuSW).length;
  let depuis = Date.now();
  const atteint = await jusqua(
    () => {
      const courant = source.requetes(estUnRecontroleDuSW).length;
      if (courant !== dernierCompte) {
        dernierCompte = courant;
        depuis = Date.now();
        return false;
      }
      return courant >= 1 && Date.now() - depuis >= calmeMs;
    },
    { delaiMs, pasMs: 25 },
  );
  if (!atteint) {
    throw new Error(
      `calme des recontrôles du Service Worker non atteint sous ${moteur} : ${dernierCompte} reçu(s), aucun calme de ${calmeMs} ms en ${delaiMs} ms`,
    );
  }
}

const attendreFenetreCsp = (page) => page.waitForTimeout(FENETRE_MESURE_CSP_MS);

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
  // de la réserve par l'ADR 0048 (ADR 0053, Conséquences). L'attente préalable de calme réduit les
  // faux rouges dus au recontrôle asynchrone du script SW (#492) ; la garantie porte ensuite sur
  // une fenêtre fixe de 1 500 ms après la violation, avec `toEqual([])` sans aucun filtre.
  await attendreLeTelechargementAnticipe(page);
  await attendreCalmeDesRecontrolesDuSW(origine, browserName);
  origine.vider();
  const issue = await provoquerViolationScriptInline(page);
  await attendreFenetreCsp(page);
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([]);
});

test("CSP EFFECTIVE sous le SW (ordre forcé #492) : un update() retardé avant la mesure tombe dans la fenêtre sans attente de calme, et avant elle avec", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await attendreLeTelechargementAnticipe(page);
  await attendreCalmeDesRecontrolesDuSW(origine, browserName);
  // Programme un recontrôle dans la page sans l'attendre depuis l'épreuve : sans l'attente de
  // calme ci-dessous, il tombe dans la fenêtre de 1 500 ms et fait échouer `toEqual([])`.
  await page.evaluate(() => {
    setTimeout(() => {
      navigator.serviceWorker.getRegistration("/").then((inscription) => inscription?.update());
    }, 50);
  });
  await attendreCalmeDesRecontrolesDuSW(origine, browserName);
  origine.vider();
  const issue = await provoquerViolationScriptInline(page);
  await attendreFenetreCsp(page);
  expect(issue.violation).toMatch(/script-src/);
  expect(await page.evaluate(() => window.__inline)).toBe(false);
  expect(origine.requetes()).toEqual([]);
});

test("CSP EFFECTIVE sous le SW (témoin négatif #492) : registration.update() retardé après la violation est détecté dans la fenêtre", async ({
  browserName,
}) => {
  navigateur = await ouvrirUnNavigateur(browserName);
  const page = await navigateur.page();
  await visiter(page, origine);
  await attendreLeTelechargementAnticipe(page);
  await attendreCalmeDesRecontrolesDuSW(origine, browserName);
  origine.vider();
  const issue = await page.evaluate(
    () =>
      new Promise((resoudre) => {
        document.addEventListener(
          "securitypolicyviolation",
          (e) => {
            setTimeout(() => {
              navigator.serviceWorker
                .getRegistration("/")
                .then((inscription) => inscription?.update())
                .catch(() => {});
            }, 50);
            resoudre({ violation: e.violatedDirective });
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
  await attendreFenetreCsp(page);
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
  await attendreCalmeDesRecontrolesDuSW(origine, browserName);
  origine.vider();
  const issue = await page.evaluate(
    () =>
      new Promise((resoudre) => {
        document.addEventListener(
          "securitypolicyviolation",
          (e) => {
            fetch("/artifacts/temoin-violation-csp").catch(() => {});
            resoudre({ violation: e.violatedDirective });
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
  await attendreFenetreCsp(page);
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
