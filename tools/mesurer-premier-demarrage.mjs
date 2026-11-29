// Mesure exploratoire du parcours réel dans Chromium avec un profil neuf et le harnais OPFS.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { cpus, totalmem, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright";
import { adressesServiesV86 } from "./v86-paths.mjs";
import { graineDuManifeste, runtimeDuManifeste } from "../tests/support/image-de-reference.mjs";

const port = 4197;
const origine = `http://127.0.0.1:${port}`;
const serveur = spawn(
  process.execPath,
  ["tools/serve.mjs", "--role", "shell", "--host", "127.0.0.1", "--port", String(port)],
  { stdio: "inherit" },
);
let contexte;
const profil = mkdtempSync(join(tmpdir(), "vault-mesure-profil-"));
try {
  for (let essai = 0; ; essai += 1) {
    try {
      if ((await fetch(`${origine}/vm/reference.html`)).ok) break;
    } catch {
      /* attente du serveur */
    }
    if (essai === 100) throw new Error("Le serveur de mesure n'a pas démarré.");
    await pause(100);
  }
  const fichier = await readFile("tools/build-reference-image/manifest.json");
  const image = JSON.parse(fichier);
  const runtime = runtimeDuManifeste(image, adressesServiesV86());
  const graine = graineDuManifeste(image);
  const manifest = {
    runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
    app: { id: image.application.id, version: image.application.version },
  };
  contexte = await chromium.launchPersistentContext(profil, { headless: true });
  const page = await contexte.newPage();
  await page.goto(`${origine}/vm/reference.html`);
  await page.waitForFunction(() => globalThis.bancReprise !== undefined);
  const executer = (payload) => page.evaluate((p) => globalThis.bancReprise.executer(p), payload);
  const debut = performance.now();
  console.log("Préparation du volume OPFS neuf…");
  const preparation = await executer({
    phase: "prepare",
    volume: "mesure-premier-demarrage",
    ...graine,
    manifest,
  });
  const preparationMs = performance.now() - debut;
  console.log(`Préparation : ${(preparationMs / 1000).toFixed(1)} s. Démarrage de la VM…`);
  const debutBoot = performance.now();
  const boot = await executer({
    phase: "live",
    volume: "mesure-premier-demarrage",
    cmdline: image.boot.cmdline,
    memoryBytes: image.boot.memoryMiB * 1024 * 1024,
    runtime,
    manifest,
    expected: { recordId: "mesure", attachmentSha256: "mesure" },
    bootTimeoutMs: 900000,
  });
  const resultat = {
    date: new Date().toISOString(),
    application: image.application,
    manifesteSha256: createHash("sha256").update(fichier).digest("hex"),
    environnement: {
      navigateur: await page.evaluate(() => navigator.userAgent),
      node: process.version,
      plateforme: `${process.platform} ${process.arch}`,
      cpu: cpus()[0]?.model,
      memoireOctets: totalmem(),
      profilNeuf: true,
    },
    preparationMs,
    preparation,
    bootTotalMs: performance.now() - debutBoot,
    timeline: boot.timeline,
    journal: boot.guestLog,
    statutInvariant: boot.invariantHttpStatus,
  };
  const sortie = process.argv[2] ?? "reports/perf/premier-demarrage-upkeep.json";
  await mkdir(dirname(sortie), { recursive: true });
  await writeFile(sortie, `${JSON.stringify(resultat, null, 2)}\n`);
  console.log(`Mesure enregistrée : ${sortie}`);
} finally {
  await contexte?.close();
  rmSync(profil, { recursive: true, force: true });
  serveur.kill();
}
