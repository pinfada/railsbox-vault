import { createServer } from "node:http";
import { test as base, expect } from "@playwright/test";
import { allerA, pageServie } from "../support/navigation-application-exterieure.mjs";

const test = base.extend({
  // Playwright exige une liste de fixtures déstructurée, même vide.
  // eslint-disable-next-line no-empty-pattern
  serveur: async ({}, use) => {
    const etat = {
      destination: "normale",
      arrivee: 0,
      redirections: 0,
    };
    const serveur = createServer(async (req, res) => {
      const chemin = new URL(req.url, "http://localhost").pathname;
      if (chemin === "/notes") {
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
          ? '<iframe id="document-applicatif" src="/cadre"></iframe>'
          : chemin === "/cadre"
            ? '<iframe id="application-servie" src="/depart"></iframe>'
            : `<body>${chemin}</body>`,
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

async function installerPages(page, serveur, destination = "normale") {
  serveur.destination = destination;
  if (destination === "bloquee") await page.route(`${serveur.url}/notes`, (route) => route.abort());
  await page.goto(serveur.url);
  await expect(pageServie(page).locator("body")).toHaveText("/depart");
}

test("#513 : l'arrivée confirme la navigation malgré la destruction du contexte", async ({
  page,
  serveur,
}) => {
  await installerPages(page, serveur);
  const prototypeLocator = Object.getPrototypeOf(page.locator("body"));
  const evaluer = prototypeLocator.evaluate;
  let evaluations = 0;
  let contexteDetruit = false;
  prototypeLocator.evaluate = function (fonction, argument, options) {
    evaluations += 1;
    return evaluer
      .call(
        this,
        async (element, { source, argument }) => {
          const resultat = (0, eval)(`(${source})`)(element, argument);
          await new Promise((resolve) => setTimeout(resolve, 100));
          return resultat;
        },
        { source: fonction.toString(), argument },
        options,
      )
      .catch((erreur) => {
        contexteDetruit = /Execution context was destroyed/.test(erreur.message);
        throw erreur;
      });
  };
  try {
    await allerA(page, "/notes", 3000);
    expect(evaluations).toBeGreaterThan(0);
    expect(contexteDetruit).toBe(true);
  } finally {
    prototypeLocator.evaluate = evaluer;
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
      expect(erreur.message).toMatch(/framenavigated/);
    }
  });
}

test("#513 : une navigation qui ne part pas échoue", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  await pageServie(page)
    .locator("body")
    .evaluate((corps) => {
      corps.ownerDocument.defaultView.setTimeout = () => 0;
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
      corps.ownerDocument.defaultView.setTimeout = () => 0;
    });
  await expect(allerA(page, "/depart", 500)).rejects.toThrow(/framenavigated/);
  await expect(pageServie(page).locator("body")).toContainText("/depart");
});

test("#513 : une vraie navigation vers l'URL déjà affichée réussit", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  await allerA(page, "/depart", 3000);
  await expect(pageServie(page).locator("body")).toHaveText("/depart");
});

test("#513 : la navigation ne défile pas la coquille", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  await page.locator("#document-applicatif").evaluate((cadre) => {
    cadre.style.marginTop = "3000px";
  });
  const avant = await page.evaluate(() => scrollY);
  await allerA(page, "/notes", 3000);
  expect(await page.evaluate(() => scrollY)).toBe(avant);
  await expect(pageServie(page).locator("body")).toHaveText("/notes");
});

test("#513 : une autre erreur d'évaluation est transmise", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  const prototype = Object.getPrototypeOf(page.locator("body"));
  const evaluation = prototype.evaluate;
  prototype.evaluate = () => Promise.reject(new Error("erreur témoin"));
  try {
    await expect(allerA(page, "/notes", 500)).rejects.toThrow("erreur témoin");
  } finally {
    prototype.evaluate = evaluation;
  }
});

test("#513 : l'arrivée absente conserve l'erreur de contexte", async ({ page, serveur }) => {
  await installerPages(page, serveur);
  const prototype = Object.getPrototypeOf(page.locator("body"));
  const evaluation = prototype.evaluate;
  prototype.evaluate = () => Promise.reject(new Error("Execution context was destroyed : témoin"));
  try {
    await expect(allerA(page, "/notes", 500)).rejects.toThrow(
      /framenavigated[\s\S]*Execution context was destroyed : témoin/,
    );
  } finally {
    prototype.evaluate = evaluation;
  }
});
