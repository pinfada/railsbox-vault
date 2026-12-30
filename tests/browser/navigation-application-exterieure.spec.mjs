import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import { allerA, pageServie } from "../support/navigation-application-exterieure.mjs";

// Copie inchangée de turbo-rails 2.0.23, déjà verrouillée par la fixture Rails.
const turbo = readFileSync(
  new URL("../fixtures/turbo-rails-2.0.23/turbo.min.txt", import.meta.url),
);
const test = base.extend({
  // Playwright exige une liste de fixtures déstructurée, même vide.
  // eslint-disable-next-line no-empty-pattern
  serveur: async ({}, use) => {
    const etat = {
      destination: "normale",
      avantReponse: async () => {},
      arrivee: 0,
      redirections: 0,
      interorigine: false,
    };
    const serveur = createServer(async (req, res) => {
      const chemin = new URL(req.url, "http://localhost").pathname;
      if (chemin === "/turbo.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end(turbo);
        return;
      }
      if (chemin === "/notes") {
        await etat.avantReponse();
        if (etat.destination === "ailleurs") {
          etat.redirections++;
          res.writeHead(302, { Location: "/autre" });
          res.end();
          return;
        }
      }
      if (chemin === "/autre") etat.arrivee++;
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        chemin === "/"
          ? `<iframe id="document-applicatif" src="${etat.interorigine ? `http://localhost:${serveur.address().port}` : ""}/cadre"></iframe>`
          : chemin === "/cadre"
            ? '<iframe id="application-servie" src="/depart"></iframe>'
            : `<html><head><script type="module" src="/turbo.js"></script></head><body>${chemin}</body></html>`,
      );
    });
    await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
    etat.url = `http://127.0.0.1:${serveur.address().port}`;
    try {
      await use(etat);
    } finally {
      await new Promise((resolve, reject) =>
        serveur.close((error) => (error ? reject(error) : resolve())),
      );
    }
  },
});

async function installerPages(
  page,
  serveur,
  destination = "normale",
  avantReponse = async () => {},
  { interorigine = false } = {},
) {
  serveur.destination = destination;
  serveur.interorigine = interorigine;
  serveur.avantReponse = avantReponse;
  if (destination === "bloquee") await page.route(`${serveur.url}/notes`, (route) => route.abort());
  await page.goto(serveur.url);
  await expect(pageServie(page).locator("body")).toHaveText("/depart");
  await expect
    .poll(() =>
      pageServie(page)
        .locator("html")
        .evaluate(() => !!window.Turbo),
    )
    .toBe(true);
}

test("#513 : la navigation ne détruit pas la réponse de l'évaluation initiale", async ({
  page,
  serveur,
}) => {
  await installerPages(page, serveur);
  const prototypeLocator = Object.getPrototypeOf(page.locator("body"));
  const evaluer = prototypeLocator.evaluate;
  let evaluations = 0;
  prototypeLocator.evaluate = function (fonction, argument, options) {
    evaluations += 1;
    return evaluer.call(
      this,
      async (element, { source, argument }) => {
        const resultat = (0, eval)(`(${source})`)(element, argument);
        await new Promise((resolve) => setTimeout(resolve, 100));
        return resultat;
      },
      { source: fonction.toString(), argument },
      options,
    );
  };
  try {
    await allerA(page, "/notes", 3000);
    expect(evaluations).toBeGreaterThan(0);
  } finally {
    prototypeLocator.evaluate = evaluer;
  }
  await expect(pageServie(page).locator("body")).toHaveText("/notes");
});

test("#513 : une lecture d'arrivée pendant le changement de document détruit le contexte", async ({
  page,
  serveur,
}) => {
  let liberer;
  const reponsePermise = new Promise((resolve) => {
    liberer = resolve;
  });
  await page.exposeBinding("libererNavigationEpreuve", () => liberer());
  await installerPages(page, serveur, "normale", () => reponsePermise);

  // L'ancien suivi lit le document APRÈS le clic. Il doit être détruit pendant cette lecture.
  // Le nouveau suivi arme waitForURL AVANT le clic et peut donc libérer la réponse directement.
  const prototypeLocator = Object.getPrototypeOf(page.locator("body"));
  const prototypeFrame = Object.getPrototypeOf(page.mainFrame());
  const evaluer = prototypeLocator.evaluate;
  const cliquer = prototypeLocator.click;
  const attendreURL = prototypeFrame.waitForURL;
  let clicParti = false;
  let lectureInterrompue = false;
  let attenteArmee = false;
  prototypeFrame.waitForURL = function (...args) {
    attenteArmee = true;
    liberer();
    return attendreURL.apply(this, args);
  };
  prototypeLocator.click = function (options) {
    clicParti = true;
    return cliquer.call(this, { ...options, noWaitAfter: true });
  };
  prototypeLocator.evaluate = function (fonction, argument, options) {
    if (!clicParti) return evaluer.call(this, fonction, argument, options);
    lectureInterrompue = true;
    return evaluer.call(
      this,
      async () => {
        await window.libererNavigationEpreuve();
        await new Promise(() => {});
      },
      undefined,
      options,
    );
  };
  try {
    await allerA(page, "/notes", 3000);
    expect(attenteArmee).toBe(true);
    expect(lectureInterrompue).toBe(false);
  } finally {
    prototypeLocator.evaluate = evaluer;
    prototypeLocator.click = cliquer;
    prototypeFrame.waitForURL = attendreURL;
    liberer();
  }
  await expect(pageServie(page).locator("body")).toHaveText("/notes");
});

for (const destination of ["bloquee", "ailleurs"]) {
  test(`#513 : une navigation ${destination} échoue`, async ({ page, serveur }) => {
    await installerPages(page, serveur, destination);
    const demandeEchouee =
      destination === "bloquee"
        ? page.waitForEvent("requestfailed", {
            predicate: (requete) => requete.url() === `${serveur.url}/notes`,
          })
        : null;
    const erreur = await allerA(page, "/notes", 1000).then(
      () => null,
      (e) => e,
    );
    expect(erreur).not.toBeNull();
    if (destination === "ailleurs") {
      await expect(pageServie(page).locator("body")).toContainText("/autre");
      expect(serveur.redirections).toBe(1);
      expect(serveur.arrivee).toBeGreaterThan(0);
      expect(erreur.message).toMatch(/Timeout|timeout/);
    } else {
      const requete = await demandeEchouee;
      expect(requete.failure()?.errorText).toBeTruthy();
      expect(erreur.message).toMatch(
        /ERR_FAILED|NS_ERROR|cancelled|canceled|Blocked by Web Inspector/i,
      );
    }
  });
}

test("#513 : une navigation qui ne part pas échoue", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  await pageServie(page)
    .locator("body")
    .evaluate((corps) => {
      corps.addEventListener("click", (evenement) => evenement.preventDefault());
    });
  await expect(allerA(page, "/notes", 500)).rejects.toThrow(/framenavigated/);
  await expect(pageServie(page).locator("body")).toContainText("/depart");
});

test("#513 : une URL déjà affichée ne prouve pas que la navigation est partie", async ({
  page,
  serveur,
}) => {
  await installerPages(page, serveur);
  await pageServie(page)
    .locator("body")
    .evaluate((corps) => {
      corps.addEventListener("click", (evenement) => evenement.preventDefault());
    });
  await expect(allerA(page, "/depart", 500)).rejects.toThrow(/framenavigated/);
  await expect(pageServie(page).locator("body")).toContainText("/depart");
});

test("#513 : une vraie navigation vers l'URL déjà affichée réussit", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  await allerA(page, "/depart", 3000);
  await expect(pageServie(page).locator("body")).toHaveText("/depart");
});

test("#513 : le cadre applicatif sous le pli reste navigable", async ({ page, serveur }) => {
  await installerPages(page, serveur, "normale", async () => {}, { interorigine: true });
  await page.locator("#document-applicatif").evaluate((cadre) => {
    cadre.style.marginTop = "3000px";
  });
  expect(
    await page
      .locator("#document-applicatif")
      .evaluate((cadre) => cadre.getBoundingClientRect().top),
  ).toBeGreaterThan(720);
  await allerA(page, "/notes", 3000);
  await expect(pageServie(page).locator("body")).toHaveText("/notes");
});
