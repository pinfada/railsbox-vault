import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  ANNOTATION_RECUPERATION_WEBKIT,
  instrumenterNavigationWebkit,
} from "../support/navigation-webkit.mjs";

function pageFactice({ goto, url = "about:blank", etat } = {}) {
  return {
    goto,
    url: () => url,
    evaluate: async () => etat ?? { url, pret: "complete" },
  };
}

test("une navigation WebKit saine n'est jamais rejouée", async () => {
  const appels = [];
  const reponse = { status: 200 };
  const page = pageFactice({
    goto: async (...argumentsRecus) => {
      appels.push(argumentsRecus);
      return reponse;
    },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:4173",
    attendre: async () => {},
  });

  assert.equal(await page.goto("/vm/enveloppe.html"), reponse);
  assert.equal(appels.length, 1);
});

test("les moteurs autres que WebKit ne sont pas instrumentés", async () => {
  const goto = async () => "réponse";
  const page = pageFactice({ goto });

  assert.equal(instrumenterNavigationWebkit(page, { browserName: "chromium" }), false);
  assert.equal(instrumenterNavigationWebkit(page, { browserName: "firefox" }), false);
  assert.equal(page.goto, goto);
});

test("un timeout court explicite de l'épreuve garde la main sans sonde", async () => {
  const appels = [];
  const page = pageFactice({
    goto: async (...argumentsRecus) => {
      appels.push(argumentsRecus);
      throw new Error("Timeout 1000ms exceeded");
    },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:4173",
    delaiMs: 10_000,
    attendre: async () => {
      throw new Error("la sonde ne doit pas s'armer pour un timeout <= delaiMs");
    },
  });

  await assert.rejects(() => page.goto("/vm/enveloppe.html", { timeout: 1_000 }), /1000ms/);
  assert.equal(appels.length, 1);
});

test("signature 1 (#217) : page complète + goto bloqué déclenche une navigation identique annotée", async () => {
  const appels = [];
  const annotations = [];
  const journaux = [];
  const reponseRecuperee = { status: 200, reprise: true };
  const page = pageFactice({
    goto: async (...argumentsRecus) => {
      appels.push(argumentsRecus);
      if (appels.length === 1) return new Promise(() => {});
      return reponseRecuperee;
    },
    etat: { url: "http://127.0.0.1:4173/index.html", pret: "complete" },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:4173",
    attendre: async () => {},
    annoter: (annotation) => annotations.push(annotation),
    journaliser: (message) => journaux.push(message),
  });

  assert.equal(await page.goto("/index.html"), reponseRecuperee);
  assert.deepEqual(appels, [
    ["/index.html", undefined],
    ["/index.html", undefined],
  ]);
  assert.equal(annotations.length, 1);
  assert.equal(annotations[0].type, ANNOTATION_RECUPERATION_WEBKIT);
  assert.match(annotations[0].description, /index\.html/);
  assert.match(journaux[0], /WebKit navigation récupérée/);
});

test("signature 2 (49653229546) : page restée sur about:blank malgré serveur local sain est récupérée et annotée", async () => {
  const appels = [];
  const annotations = [];
  const sondes = [];
  const reponseRecuperee = { status: 200 };
  const page = pageFactice({
    goto: async (...argumentsRecus) => {
      appels.push(argumentsRecus);
      if (appels.length === 1) return new Promise(() => {});
      return reponseRecuperee;
    },
    etat: { url: "about:blank", pret: "complete" },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:4173",
    attendre: async () => {},
    sonderServeurLocal: async (url) => {
      sondes.push(url);
      return true;
    },
    annoter: (annotation) => annotations.push(annotation),
    journaliser: () => {},
  });

  assert.equal(await page.goto("/vm/enveloppe.html"), reponseRecuperee);
  assert.deepEqual(sondes, ["http://127.0.0.1:4173/vm/enveloppe.html"]);
  assert.equal(appels.length, 2);
  assert.equal(annotations.length, 1);
  assert.equal(annotations[0].type, ANNOTATION_RECUPERATION_WEBKIT);
  assert.match(annotations[0].description, /about:blank/);
});

test("serveur local arrêté ou en erreur : about:blank n'est PAS récupéré (préserve les tests hors ligne)", async () => {
  let rejeter;
  let appels = 0;
  const premiere = new Promise((_, reject) => {
    rejeter = reject;
  });
  const page = pageFactice({
    goto: async () => {
      appels += 1;
      return premiere;
    },
    etat: { url: "about:blank", pret: "complete" },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:4173",
    attendre: async () => {},
    sonderServeurLocal: async () => false,
  });

  const navigation = page.goto("/vm/enveloppe.html");
  await new Promise((r) => setTimeout(r, 10));
  rejeter(new Error("ERR_CONNECTION_REFUSED"));
  await assert.rejects(() => navigation, /ERR_CONNECTION_REFUSED/);
  assert.equal(appels, 1);
});

test("hôte non local sur about:blank : la sonde locale refuse et ne rejoue jamais", async () => {
  let resoudre;
  let appels = 0;
  let sondeAppelee = false;
  const premiere = new Promise((resolve) => {
    resoudre = resolve;
  });
  const page = pageFactice({
    goto: async () => {
      appels += 1;
      return premiere;
    },
    etat: { url: "about:blank", pret: "complete" },
  });

  instrumenterNavigationWebkit(page, {
    browserName: "webkit",
    baseURL: "https://example.test",
    attendre: async () => {},
    sonderServeurLocal: async () => {
      sondeAppelee = true;
      return true;
    },
  });

  const navigation = page.goto("https://example.test/page");
  await new Promise((r) => setTimeout(r, 10));
  resoudre("originale");
  assert.equal(await navigation, "originale");
  assert.equal(appels, 1);
  assert.equal(sondeAppelee, false);
});

test("la sonde serveur par défaut vérifie réellement un serveur HTTP local en HEAD", async () => {
  const serveur = createServer((req, res) => {
    res.writeHead(req.method === "HEAD" ? 200 : 500).end();
  });
  await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
  const { port } = serveur.address();
  try {
    let appels = 0;
    const annotations = [];
    const page = pageFactice({
      goto: async () => {
        appels += 1;
        if (appels === 1) return new Promise(() => {});
        return { status: 200 };
      },
      etat: { url: "about:blank", pret: "complete" },
    });

    instrumenterNavigationWebkit(page, {
      browserName: "webkit",
      baseURL: `http://127.0.0.1:${port}`,
      attendre: async () => {},
      annoter: (a) => annotations.push(a),
      journaliser: () => {},
    });

    const resultat = await page.goto("/vm/enveloppe.html");
    assert.deepEqual(resultat, { status: 200 });
    assert.equal(appels, 2);
    assert.equal(annotations.length, 1);
  } finally {
    await new Promise((resolve) => serveur.close(resolve));
  }
});
