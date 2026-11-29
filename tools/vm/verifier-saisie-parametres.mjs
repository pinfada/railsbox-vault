/* global window, document */
// Vérification navigateur isolée ; le serveur ne publie que les fichiers nécessaires au test.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const fichiers = new Map([
  [
    "/coquille/saisie-parametres.mjs",
    new URL("../../public/coquille/saisie-parametres.mjs", import.meta.url),
  ],
  [
    "/src/vm/parametres-applicatifs.mjs",
    new URL("../../src/vm/parametres-applicatifs.mjs", import.meta.url),
  ],
  ["/coquille/parcours.css", new URL("../../public/coquille/parcours.css", import.meta.url)],
  [
    "/src/coquille/courtier-de-parametres.mjs",
    new URL("../../src/coquille/courtier-de-parametres.mjs", import.meta.url),
  ],
  ["/src/vm/canal-parametres.mjs", new URL("../../src/vm/canal-parametres.mjs", import.meta.url)],
]);
const serveur = createServer((requete, reponse) => {
  if (requete.url === "/") {
    reponse.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    reponse.end(
      '<!doctype html><html lang="fr"><head><link rel="stylesheet" href="/coquille/parcours.css"></head><body><main><h1>Test</h1></main></body></html>',
    );
    return;
  }
  const fichier = fichiers.get(requete.url);
  if (!fichier) {
    reponse.writeHead(404).end();
    return;
  }
  reponse.writeHead(200, {
    "content-type": requete.url.endsWith(".css")
      ? "text/css; charset=utf-8"
      : "text/javascript; charset=utf-8",
  });
  reponse.end(readFileSync(fichier));
});
await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
let navigateur;
try {
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  navigateur = await chromium.launch({
    headless: true,
    ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  });
  const page = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`http://127.0.0.1:${serveur.address().port}/`);
  await page.evaluate(async () => {
    const { creerSaisieParametres } = await import("/coquille/saisie-parametres.mjs");
    window.reponses = [];
    window.saisie = creerSaisieParametres({
      document,
      envoyer: (valeur) => window.reponses.push(valeur),
    });
    window.saisie.demander({ id: "test1", noms: ["APP_PASSWORD", "APP_TOKEN"] });
  });
  assert.equal(await page.getByRole("dialog").isVisible(), true);
  assert.equal(await page.getByLabel("APP_PASSWORD").getAttribute("type"), "password");
  await page.getByLabel("APP_PASSWORD").fill("essai-un");
  await page.getByLabel("APP_TOKEN").fill("essai-deux");
  await page.getByRole("button", { name: "Continuer" }).click();
  assert.deepEqual(await page.evaluate(() => window.reponses), [
    { id: "test1", valeurs: { APP_PASSWORD: "essai-un", APP_TOKEN: "essai-deux" } },
  ]);
  assert.equal(await page.locator("dialog").count(), 0);
  await page.evaluate(() => window.saisie.demander({ id: "test2", noms: ["APP_PASSWORD"] }));
  await page.getByLabel("APP_PASSWORD").fill("à-effacer");
  await page.keyboard.press("Escape");
  assert.deepEqual((await page.evaluate(() => window.reponses)).at(-1), {
    id: "test2",
    annule: true,
  });
  assert.equal(await page.locator("dialog").count(), 0);
  await page.evaluate(async () => {
    const { creerSaisieParametres } = await import("/coquille/saisie-parametres.mjs");
    const { creerCourtierDeParametres } = await import("/src/coquille/courtier-de-parametres.mjs");
    const { creerCanalParametres } = await import("/src/vm/canal-parametres.mjs");
    const ports = new MessageChannel();
    const courtier = creerCourtierDeParametres({
      identifiant: () => "parcours",
      notifier: (message) => ports.port1.postMessage(message),
    });
    const saisie = creerSaisieParametres({
      document,
      envoyer: (message) => ports.port2.postMessage(message),
    });
    ports.port1.onmessage = ({ data }) =>
      data.annule ? courtier.annuler(data.id) : courtier.recevoir(data.id, data.valeurs);
    ports.port2.onmessage = ({ data }) => saisie.demander(data);
    window.journalTest = "";
    const canal = creerCanalParametres({
      autorises: ["APP_PASSWORD"],
      obtenirValeurs: (noms) => courtier.demander(noms),
      envoyer: (trame) => {
        window.trameTest = trame;
        queueMicrotask(() => {
          window.journalTest += canal.filtrer(`${trame}@VLC1 OK\n`);
        });
      },
    });
    window.resultatTest = canal.resultat;
    window.journalTest += canal.filtrer("@VLC1 PRET\n");
  });
  await page.getByLabel("APP_PASSWORD").fill("secret-jetable-parcours");
  await page.getByRole("button", { name: "Continuer" }).click();
  assert.equal(await page.evaluate(() => window.resultatTest), "enregistre");
  const preuve = await page.evaluate(() => ({
    journal: window.journalTest,
    trame: window.trameTest,
  }));
  assert.equal(preuve.journal.includes("secret-jetable-parcours"), false);
  assert.equal(preuve.journal.includes(preuve.trame.trim()), false);
  assert.equal(await page.locator("dialog").count(), 0);
  console.log("Saisie navigateur : validation, annulation et échange privé simulé vérifiés.");
} finally {
  await navigateur?.close();
  await new Promise((resolve) => serveur.close(resolve));
}
