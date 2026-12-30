import { test, expect } from "@playwright/test";
import { allerA, pageServie } from "../support/navigation-application-exterieure.mjs";

async function installerPages(page, destination = "normale", avantReponse = async () => {}) {
  await page.route("http://exemple.test/**", async (route) => {
    const chemin = new URL(route.request().url()).pathname;
    if (chemin === "/notes") {
      await avantReponse();
      if (destination === "bloquee") return route.abort();
      if (destination === "ailleurs")
        return route.fulfill({ status: 302, headers: { location: "/autre" } });
    }
    return route.fulfill({
      contentType: "text/html",
      body:
        chemin === "/"
          ? '<iframe id="document-applicatif" src="/cadre"></iframe>'
          : chemin === "/cadre"
            ? '<iframe id="application-servie" src="/depart"></iframe>'
            : `<body>${chemin}</body>`,
    });
  });
  await page.goto("http://exemple.test/");
}

test("#513 : la navigation ne détruit pas la réponse de l'évaluation initiale", async ({
  page,
}) => {
  await installerPages(page);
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
    expect(evaluations).toBe(1);
  } finally {
    prototypeLocator.evaluate = evaluer;
  }
  await expect(pageServie(page).locator("body")).toHaveText("/notes");
});

test("#513 : une lecture d'arrivée pendant le changement de document détruit le contexte", async ({
  page,
}) => {
  let liberer;
  const reponsePermise = new Promise((resolve) => {
    liberer = resolve;
  });
  await page.exposeBinding("libererNavigationEpreuve", () => liberer());
  await installerPages(page, "normale", () => reponsePermise);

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
  test(`#513 : une navigation ${destination} échoue`, async ({ page }) => {
    await installerPages(page, destination);
    await expect(allerA(page, "/notes", 500)).rejects.toThrow();
  });
}

test("#513 : une navigation qui ne part pas échoue", async ({ page }) => {
  await installerPages(page);
  await pageServie(page)
    .locator("body")
    .evaluate((corps) => {
      corps.addEventListener("click", (evenement) => evenement.preventDefault());
    });
  await expect(allerA(page, "/notes", 500)).rejects.toThrow();
});

test("#513 : une URL déjà affichée ne prouve pas que la navigation est partie", async ({
  page,
}) => {
  await installerPages(page);
  await pageServie(page)
    .locator("body")
    .evaluate((corps) => {
      corps.addEventListener("click", (evenement) => evenement.preventDefault());
    });
  await expect(allerA(page, "/depart", 500)).rejects.toThrow();
});

test("#513 : une vraie navigation vers l'URL déjà affichée réussit", async ({ page }) => {
  await installerPages(page);
  await allerA(page, "/depart", 3000);
  await expect(pageServie(page).locator("body")).toHaveText("/depart");
});
