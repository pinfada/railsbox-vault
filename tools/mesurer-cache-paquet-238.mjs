// Banc de la recette de reprise, sur les trois arbres épinglés du protocole #238.
// Une seule instance de cette commande sur l'exécutant. Aucun essai de remplacement.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { closeSync, createReadStream, openSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { cpus, freemem, tmpdir, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { relever } from "./memoire-processus.mjs";
import { adressesServiesV86 } from "./v86-paths.mjs";

const REVISIONS = {
  A: "6c7c63f27a359b608e1464dac0f7018e4827e917",
  B: "66c6f1fcdacd2c3d1f7e946b0d7539916e095d82",
  C: "2a1f1f46ff5a7155a420ad2b7e3212223b8f3fd5",
};
const ORDRES = ["ABC", "ABC", "BCA", "CAB", "CBA", "BAC", "ACB"];
const ORIGINE = "http://127.0.0.1:4188";
const VOLUME = "mesure-cache-paquet-238";
const RAPPORTS = resolve("reports/mesure-cache-paquet-238");
const SANTE = [
  "acquisitionRuntimeMs",
  "initEmulateurMs",
  "premierOctetSerieMs",
  "noyauVersMontageMs",
  "montageVersLancementMs",
  "lancementVersPontMs",
  "pontVersSanteMs",
];

const lireJson = (chemin) => JSON.parse(readFileSync(chemin, "utf8"));
const git = (...args) => execFileSync("git", args, { stdio: "inherit" });

async function preparerArbres(dossier) {
  const arbres = {};
  for (const [lettre, revision] of Object.entries(REVISIONS)) {
    git("fetch", "--no-tags", "origin", revision);
    const arbre = join(dossier, lettre);
    git("worktree", "add", "--detach", arbre, revision);
    arbres[lettre] = arbre;
    await symlink(resolve("artifacts"), join(arbre, "artifacts"), "dir");
    await cp("vendor/v86/artefacts", join(arbre, "vendor/v86/artefacts"), { recursive: true });
  }
  return arbres;
}

async function verifierImage(manifeste) {
  const empreintes = {};
  for (const { name, byteSize, sha256 } of manifeste.artifacts) {
    if (basename(name) !== name) throw new Error(`Nom d'artefact refusé : ${name}`);
    const hash = createHash("sha256");
    let taille = 0;
    for await (const octets of createReadStream(join("artifacts/reference-image", name))) {
      taille += octets.length;
      hash.update(octets);
    }
    const obtenue = hash.digest("hex");
    if (taille !== byteSize || obtenue !== sha256)
      throw new Error(`Artefact non conforme : ${name}`);
    empreintes[name] = obtenue;
  }
  return empreintes;
}

async function configuration(arbre, manifeste) {
  // Le même descripteur, racines comprises, est transmis aux trois révisions.
  const { graineDuManifeste, runtimeDuManifeste } = await import(
    join(arbre, "tests/support/image-de-reference.mjs")
  );
  const contrat = lireJson("apps/reference/vault-invariant.json");
  const { version } = lireJson("package.json");
  const manifest = {
    runtime: { version, minWriter: version, artifact: null },
    app: { id: contrat.application.id, version: contrat.application.version },
  };
  const graines = graineDuManifeste(manifeste);
  const runtime = runtimeDuManifeste(manifeste, adressesServiesV86());
  if (!runtime.disqueSysteme.paquet.racine) throw new Error("Racine du paquet absente");
  return {
    prepare: { phase: "prepare", volume: VOLUME, manifest, ...graines },
    boot: {
      volume: VOLUME,
      manifest,
      runtime,
      cmdline: manifeste.boot.cmdline,
      memoryBytes: manifeste.boot.memoryMiB * 2 ** 20,
      expected: { recordId: contrat.record.id, attachmentSha256: contrat.attachment.sha256 },
      bootTimeoutMs: 300_000,
    },
  };
}

async function attendreServeur(serveur) {
  const limite = Date.now() + 30_000;
  while (Date.now() < limite && serveur.exitCode === null) {
    const reponse = await fetch(`${ORIGINE}/vm/reference.html`, {
      signal: AbortSignal.timeout(1_000),
    }).catch(() => null);
    if (reponse?.ok) return;
    await pause(200);
  }
  throw new Error("Le serveur du banc ne répond pas");
}

function minuteur(promise) {
  let minuterie;
  return Promise.race([
    promise,
    new Promise((_, rejeter) => {
      minuterie = setTimeout(() => rejeter(new Error("Harnais muet après 360 s")), 360_000);
    }),
  ]).finally(() => clearTimeout(minuterie));
}

async function echantillonner(cdp, signal, bilan) {
  while (!signal.aborted) {
    try {
      const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
      const relevés = relever(processInfo.map(({ id }) => id));
      let rss = 0;
      for (const { residentOctets } of relevés.values()) rss += residentOctets;
      if (rss > 0) {
        bilan.releves += 1;
        bilan.picResidentOctets = Math.max(bilan.picResidentOctets, rss);
      }
    } catch (erreur) {
      if (!signal.aborted) bilan.erreur ??= erreur.message;
    }
    await pause(1_000, null, { signal }).catch(() => {});
  }
}

async function avecNavigateur(chromium, profil, bilan, agir) {
  const contexte = await chromium.launchPersistentContext(profil, { channel: "chromium" });
  const arret = new AbortController();
  const memoire = { releves: 0, picResidentOctets: 0 };
  bilan.memoire = memoire;
  let sonde;
  try {
    bilan.chromium = contexte.browser().version();
    const cdp = await contexte.browser().newBrowserCDPSession();
    sonde = echantillonner(cdp, arret.signal, memoire);
    const page = contexte.pages()[0];
    await page.goto(`${ORIGINE}/vm/reference.html`);
    await page.waitForFunction(() => Boolean(globalThis.bancReprise));
    const executer = (options) =>
      minuteur(page.evaluate((opts) => globalThis.bancReprise.executer(opts), options));
    await agir(executer);
  } finally {
    arret.abort();
    await contexte.close();
    await sonde;
  }
}

function renseignerPhase(phase, rapport, preparationMs, lettre) {
  const segments = SANTE.map((nom) => rapport.timeline?.[nom]);
  phase.timeline = rapport.timeline;
  phase.santeGuestMs = rapport.healthMilliseconds;
  phase.invariantConforme = rapport.conforming === true;
  phase.instantane = rapport.usedSnapshot;
  phase.compteurs = rapport.timeline?.lecturePaquet ?? null;
  phase.paquet = rapport.paquet ?? null;
  phase.octetsTransferesRuntime = rapport.transferredBytes;
  if (segments.some((ms) => !Number.isFinite(ms))) throw new Error("Jalon de santé manquant");
  phase.preparationMs = preparationMs;
  phase.totalMs = Math.round(preparationMs + segments.reduce((a, b) => a + b, 0));
  if (!phase.invariantConforme || phase.instantane !== false)
    throw new Error("Invariant refusé ou instantané utilisé");
  if (lettre !== "A" && (!phase.compteurs?.lecturesOpfs || !phase.paquet?.lectureDifferee))
    throw new Error("La variante différée a démarré sans lecteur OPFS instrumenté");
}

async function releverPhase(chromium, profil, phase, agir) {
  try {
    await avecNavigateur(chromium, profil, phase, agir);
  } catch (erreur) {
    phase.echec = erreur.message;
  }
}

async function mesurer({ chromium, arbre, lettre, config, dossier, essai, sauver }) {
  const profil = await mkdtemp(join(dossier, "profil-"));
  const journal = openSync(join(RAPPORTS, `serveur-${essai.bloc}-${lettre}.log`), "w");
  const serveur = spawn(
    process.execPath,
    ["tools/serve.mjs", "--role", "shell", "--host", "127.0.0.1", "--port", "4188"],
    { cwd: arbre, stdio: ["ignore", journal, journal] },
  );
  closeSync(journal);
  const termine = once(serveur, "close").catch(() => {});
  const premier = (essai.premier = {});
  const reouverture = (essai.reouverture = {});
  let prepare = false;
  try {
    await attendreServeur(serveur);
    await releverPhase(chromium, profil, premier, async (executer) => {
      const debut = performance.now();
      const resultat = await executer(config.prepare);
      const preparationMs = performance.now() - debut;
      if (resultat.bytesWritten !== config.prepare.appDiskBytes)
        throw new Error("Le volume neuf n'a pas reçu la graine entière");
      prepare = true;
      renseignerPhase(
        premier,
        await executer({ ...config.boot, phase: "live" }),
        preparationMs,
        lettre,
      );
    });
    await sauver();
    if (!prepare) {
      reouverture.echec = "Volume indisponible après l'échec de la préparation";
      return;
    }
    await releverPhase(chromium, profil, reouverture, async (executer) => {
      renseignerPhase(reouverture, await executer({ ...config.boot, phase: "resume" }), 0, lettre);
    });
  } catch (erreur) {
    premier.echec ??= erreur.message;
    reouverture.echec ??= erreur.message;
  } finally {
    serveur.kill();
    await termine;
    await rm(profil, { recursive: true, force: true });
  }
}

async function principal() {
  const { chromium } = await import("@playwright/test");
  await mkdir(RAPPORTS, { recursive: true });
  const dossier = await mkdtemp(join(tmpdir(), "vault-mesure-238-"));
  const rapport = {
    revisions: REVISIONS,
    ordres: ORDRES,
    execution: process.env.GITHUB_RUN_ID,
    machine: { cpu: cpus()[0]?.model, coeurs: cpus().length, ramOctets: totalmem() },
    essai: [],
  };
  const sauver = () =>
    writeFile(join(RAPPORTS, "essais.json"), JSON.stringify(rapport, null, 2) + "\n");
  try {
    const manifeste = lireJson("tools/build-reference-image/manifest.json");
    rapport.empreintes = await verifierImage(manifeste);
    const arbres = await preparerArbres(dossier);
    const config = await configuration(arbres.C, manifeste);
    for (const [bloc, ordre] of ORDRES.entries()) {
      for (const variante of ordre) {
        const essai = {
          bloc,
          variante,
          heure: new Date().toISOString(),
          ramLibreOctets: freemem(),
        };
        rapport.essai.push(essai);
        await sauver();
        await mesurer({
          chromium,
          arbre: arbres[variante],
          lettre: variante,
          config,
          dossier,
          essai,
          sauver,
        });
        await sauver();
        console.log(JSON.stringify(essai));
      }
    }
  } catch (erreur) {
    rapport.echec = erreur.message;
    throw erreur;
  } finally {
    await sauver();
    await rm(dossier, { recursive: true, force: true });
    git("worktree", "prune");
  }
}

if (process.argv.includes("--plan")) {
  console.log(JSON.stringify({ revisions: REVISIONS, ordres: ORDRES }, null, 2));
} else {
  await principal();
}
