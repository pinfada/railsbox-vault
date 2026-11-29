/* global Worker, document */
// VM réelle et OPFS chiffré sur une origine et un profil entièrement jetables.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { RACINE_DEPOT } from "./boot-reference.mjs";
import { preparerImagesNavigateur } from "./preparer-images-navigateur.mjs";

const parent = resolve(tmpdir());
const dossier = mkdtempSync(join(parent, "vault-navigateur-experience-"));
if (
  dirname(resolve(dossier)) !== parent ||
  !basename(dossier).startsWith("vault-navigateur-experience-")
)
  throw new Error("Dossier temporaire inattendu.");
let serveur;
let navigateur;
try {
  console.log("Préparation des images expérimentales dans un dossier temporaire…");
  const images = await preparerImagesNavigateur(dossier, "railsbox-vault-experience:upkeep-auto");
  const roles = {
    wasm: join(RACINE_DEPOT, "node_modules/v86/build/v86.wasm"),
    disqueSysteme: images.disque,
    ...Object.fromEntries(
      ["bios", "vgaBios", "kernel", "initrd"].map((role) => [
        role,
        join(images.source, images.manifeste.boot[role]),
      ]),
    ),
  };
  serveur = createServer((requete, reponse) => {
    const url = new URL(requete.url, "http://localhost");
    if (url.pathname === "/")
      return reponse
        .writeHead(200, { "content-type": "text/html" })
        .end("<!doctype html><title>Essai isolé</title>");
    if (url.pathname === "/configuration")
      return reponse.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          tailleGraine: statSync(images.graine).size,
          cmdline: images.manifeste.boot.cmdline,
          memoryBytes: images.manifeste.boot.memoryMiB * 1024 * 1024,
        }),
      );
    let fichier;
    if (url.pathname === "/worker.mjs")
      fichier = join(RACINE_DEPOT, "tools/vm/parametres-guest-opfs-worker.mjs");
    else if (url.pathname === "/coquille/saisie-parametres.mjs")
      fichier = join(RACINE_DEPOT, "public/coquille/saisie-parametres.mjs");
    else if (url.pathname === "/v86/libv86.mjs")
      fichier = join(RACINE_DEPOT, "node_modules/v86/build/libv86.mjs");
    else if (url.pathname === "/graine") fichier = images.graine;
    else if (/^\/artefact\/[A-Za-z]+$/.test(url.pathname))
      fichier = roles[url.pathname.split("/").at(-1)];
    else if (/^\/src\/[A-Za-z0-9_/-]+\.mjs$/.test(url.pathname))
      fichier = join(RACINE_DEPOT, url.pathname.slice(1));
    if (!fichier || !existsSync(fichier)) return reponse.writeHead(404).end();
    reponse.writeHead(200, {
      "content-type": fichier.endsWith(".mjs") ? "text/javascript" : "application/octet-stream",
      "content-length": statSync(fichier).size,
    });
    createReadStream(fichier).pipe(reponse);
  });
  await new Promise((resolve) => serveur.listen(0, "127.0.0.1", resolve));
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  navigateur = await chromium.launchPersistentContext(join(dossier, "profil"), {
    headless: true,
    ...(existsSync(chrome) ? { executablePath: chrome } : {}),
  });
  const page = await navigateur.newPage();
  await page.exposeFunction("progresDuBanc", (phase) => console.log(`Banc : ${phase}`));
  await page.goto(`http://127.0.0.1:${serveur.address().port}/`);
  await page.evaluate(async () => {
    const { creerSaisieParametres } = await import("/coquille/saisie-parametres.mjs");
    const canal = new MessageChannel();
    let pret, echec;
    globalThis.attenteSaisie = new Promise((resolve, reject) => {
      pret = resolve;
      echec = reject;
    });
    const saisie = creerSaisieParametres({
      document,
      envoyer: (message) => canal.port1.postMessage(message),
    });
    canal.port1.onmessage = ({ data }) => {
      if (saisie.demander(data)) pret();
      else echec(new Error("Boîte de saisie refusée."));
    };
    globalThis.resultatDuBanc = new Promise((resolve, reject) => {
      const worker = new Worker("/worker.mjs?use-scheduling-api", { type: "module" });
      worker.onmessage = ({ data }) => {
        if (data.phase) globalThis.progresDuBanc(data.phase);
        else if (data.erreur) {
          echec(new Error(data.erreur));
          reject(new Error(data.erreur));
        } else if (data.resultat) resolve(data.resultat);
      };
      worker.onerror = (erreur) => {
        echec(new Error(erreur.message));
        reject(new Error(erreur.message));
      };
      worker.postMessage(null, [canal.port2]);
    });
  });
  await page.evaluate(() => globalThis.attenteSaisie);
  await page
    .getByLabel("UPKEEP_PASSWORD")
    .fill(randomBytes(24).toString("hex"), { timeout: 900000 });
  await page.getByRole("button", { name: "Continuer" }).click();
  const resultat = await page.evaluate(() => globalThis.resultatDuBanc);
  assert.equal(resultat.premier.etat, "enregistre");
  assert.equal(resultat.second.etat, "existant");
  assert.equal(resultat.demandes, 1);
  assert.equal(resultat.premier.serieSaine && resultat.second.serieSaine, true);
  assert.equal(resultat.clairAbsent, true);
  assert.ok(resultat.fichiers > 0);
  console.log(
    `Deux connexions réussies, une seule saisie, valeur absente en clair de ${resultat.fichiers} fichiers OPFS.`,
  );
} finally {
  await navigateur?.close();
  if (serveur) await new Promise((resolve) => serveur.close(resolve));
  rmSync(dossier, { recursive: true, force: true });
}
