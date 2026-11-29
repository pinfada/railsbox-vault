/* global Worker */
// Navigateur isolé et origine locale éphémère ; aucun profil ni coffre de l'utilisateur.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const serveur = createServer((requete, reponse) => {
  if (requete.url === "/") {
    reponse
      .writeHead(200, { "content-type": "text/html" })
      .end("<!doctype html><title>Test isolé</title>");
    return;
  }
  let fichier;
  if (requete.url === "/worker.mjs")
    fichier = new URL("./parametres-opfs-worker.mjs", import.meta.url);
  else if (/^\/src\/[A-Za-z0-9_/-]+\.mjs$/.test(requete.url))
    fichier = new URL(`../..${requete.url}`, import.meta.url);
  if (!fichier || !existsSync(fichier)) {
    reponse.writeHead(404).end();
    return;
  }
  reponse
    .writeHead(200, { "content-type": "text/javascript; charset=utf-8" })
    .end(readFileSync(fichier));
});
await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
let navigateur;
try {
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  navigateur = await chromium.launch({
    headless: true,
    ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  });
  const page = await navigateur.newPage();
  await page.goto(`http://127.0.0.1:${serveur.address().port}/`);
  const resultat = await page.evaluate(
    () =>
      new Promise((resoudre, rejeter) => {
        const worker = new Worker("/worker.mjs", { type: "module" });
        worker.onmessage = ({ data }) => {
          worker.terminate();
          resoudre(data);
        };
        worker.onerror = () => {
          worker.terminate();
          rejeter(new Error("Worker de test indisponible."));
        };
      }),
  );
  assert.deepEqual(resultat.erreur, undefined);
  assert.equal(resultat.relu, true);
  assert.equal(resultat.clairAbsent, true);
  assert.equal(resultat.refusMauvaiseCle, true);
  assert.ok(resultat.fichiers > 0);
  console.log(
    `Volume OPFS chiffré : relecture après fermeture, valeur absente en clair de ${resultat.fichiers} fichiers.`,
  );
} finally {
  await navigateur?.close();
  await new Promise((resolve) => serveur.close(resolve));
}
