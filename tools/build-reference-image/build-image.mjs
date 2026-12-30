// Construit l'image de référence : rootfs bootable, disque applicatif, noyau,
// initrd et micrologiciels, puis écrit le manifeste.
//
// La construction refuse de commencer si un artefact n'est pas épinglé ou si un
// secret est requis (`verify-pinning.mjs`).
//
// Elle n'écrit jamais sur le disque de l'hôte autre chose que
// `artifacts/reference-image/` : l'archive du rootfs est transmise en flux du
// `docker export` au conteneur fabricant de systèmes de fichiers, sans fichier
// intermédiaire de 1,5 Gio sur un montage lié Windows.
//
// Options : --sans-cache, --seulement=rootfs|precedent|app|firmware, --taille-app=<Mio>,
// --avec-instantane ou VAULT_IMAGE_AVEC_INSTANTANE=1 (après `npm run vm:fetch`).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { ecrireManifeste, DOSSIER_ARTEFACTS, RACINE_DEPOT } from "./manifest.mjs";
import { fabriquerLePaquet } from "../paquet/fabriquer-paquet.mjs";
import { compresserDeterministe, nomServi } from "../paquet/compression.mjs";
import { verifierEpinglage } from "./verify-pinning.mjs";

const dossierOutils = dirname(fileURLToPath(import.meta.url));
const sources = JSON.parse(readFileSync(join(dossierOutils, "sources.json"), "utf8"));

const ETIQUETTES = {
  rootfs: process.env.VAULT_ETIQUETTE_ROOTFS ?? "railsbox-vault-reference-rootfs:local",
  fabricant: process.env.VAULT_ETIQUETTE_FABRICANT ?? "railsbox-vault-diskbuilder:local",
};

const options = analyserArguments(process.argv.slice(2));

/**
 * @param {string[]} arguments_
 * @returns {{ sansCache: boolean, seulement: string | null, tailleApp: number, avecInstantane: boolean }}
 */
function analyserArguments(arguments_) {
  let sansCache = false;
  let seulement = null;
  let tailleApp = sources.disk.appDiskMiB;
  let avecInstantane = process.env.VAULT_IMAGE_AVEC_INSTANTANE === "1";

  for (const argument of arguments_) {
    if (argument === "--sans-cache") sansCache = true;
    else if (argument === "--avec-instantane") avecInstantane = true;
    else if (argument.startsWith("--seulement=")) seulement = argument.slice("--seulement=".length);
    else if (argument.startsWith("--taille-app="))
      tailleApp = Number.parseInt(argument.slice(13), 10);
    else {
      console.error(`option inconnue : ${argument}`);
      process.exit(64);
    }
  }
  if (!Number.isInteger(tailleApp) || tailleApp < 64) {
    console.error(`taille du disque applicatif invalide : ${tailleApp}`);
    process.exit(64);
  }
  return { sansCache, seulement, tailleApp, avecInstantane };
}

/**
 * @param {string} etape
 * @param {string[]} arguments_
 */
function executer(etape, arguments_) {
  const debut = Date.now();
  const resultat = spawnSync("docker", arguments_, { stdio: "inherit", cwd: RACINE_DEPOT });
  if (resultat.error) {
    echouer(`Docker est indisponible (${etape}) : ${resultat.error.message}`, 127);
  }
  if (resultat.status !== 0) {
    echouer(`échec de l'étape « ${etape} » (code ${resultat.status})`, resultat.status ?? 1);
  }
  return Date.now() - debut;
}

/**
 * @param {string} message
 * @param {number} code
 * @returns {never}
 */
function echouer(message, code) {
  console.error(message);
  process.exit(code);
}

/** Vérifie l'épinglage avant tout appel à Docker. */
function verifier() {
  const { anomalies, fichiers } = verifierEpinglage();
  if (anomalies.length > 0) {
    console.error("Construction refusée : la chaîne n'est pas entièrement épinglée.");
    for (const anomalie of anomalies) console.error(`  · [${anomalie.code}] ${anomalie.message}`);
    process.exit(1);
  }
  console.log(`→ épinglage vérifié (${fichiers.length} Dockerfiles, sources.json conforme)`);
}

/** Télécharge les micrologiciels et vérifie leur empreinte. */
async function recupererMicrologiciels() {
  for (const fichier of sources.firmware.files) {
    const destination = join(DOSSIER_ARTEFACTS, fichier.name);
    if (existsSync(destination) && empreinte(destination) === fichier.sha256) {
      console.log(`→ ${fichier.name} déjà présent et conforme`);
      continue;
    }
    console.log(`→ téléchargement de ${fichier.name}…`);
    const reponse = await fetch(fichier.url);
    if (!reponse.ok) {
      echouer(`téléchargement refusé (${reponse.status}) : ${fichier.url}`, 1);
    }
    const contenu = Buffer.from(await reponse.arrayBuffer());
    const obtenue = createHash("sha256").update(contenu).digest("hex");
    if (obtenue !== fichier.sha256) {
      echouer(
        `empreinte inattendue pour ${fichier.name} : ${obtenue} au lieu de ${fichier.sha256}`,
        1,
      );
    }
    if (contenu.byteLength !== fichier.byteSize) {
      echouer(`taille inattendue pour ${fichier.name} : ${contenu.byteLength} octets`, 1);
    }
    writeFileSync(destination, contenu);
  }
}

/**
 * @param {string} chemin
 * @returns {string}
 */
function empreinte(chemin) {
  return createHash("sha256").update(readFileSync(chemin)).digest("hex");
}

/**
 * Exporte une image et fabrique un système de fichiers, en flux.
 *
 * @param {{ etiquette: string, nom: string, type: string, sousArbre: string, tailleMiB?: number }} parametres
 * @returns {Promise<number>} durée en millisecondes
 */
function fabriquerDisque({ etiquette, nom, type, sousArbre, tailleMiB }) {
  const debut = Date.now();
  return new Promise((resoudre, rejeter) => {
    const creation = spawnSync("docker", ["create", "--platform", "linux/386", etiquette], {
      encoding: "utf8",
    });
    if (creation.status !== 0) {
      rejeter(new Error(`docker create a échoué : ${creation.stderr}`));
      return;
    }
    const conteneur = creation.stdout.trim();

    const exportation = spawn("docker", ["export", conteneur], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const fabrication = spawn(
      "docker",
      [
        "run",
        "--rm",
        "-i",
        "-v",
        `${DOSSIER_ARTEFACTS}:/sortie`,
        "-e",
        `MARGE_POURCENT=${sources.disk.rootfsMarginPercent}`,
        "-e",
        `MARGE_MIB=${sources.disk.rootfsMarginMiB}`,
        "-e",
        `BLOC=${sources.disk.blockSize}`,
        ETIQUETTES.fabricant,
        nom,
        type,
        sousArbre,
        ...(tailleMiB ? [String(tailleMiB)] : []),
      ],
      { stdio: ["pipe", "inherit", "inherit"] },
    );

    exportation.stdout.pipe(fabrication.stdin);

    fabrication.on("close", (code) => {
      spawnSync("docker", ["rm", "-f", conteneur], { stdio: "ignore" });
      if (code === 0) resoudre(Date.now() - debut);
      else rejeter(new Error(`fabrication de ${nom}.${type} échouée (code ${code})`));
    });
    fabrication.on("error", rejeter);
  });
}

async function fabriquerLeRootfs(durees, sansCache) {
  const cache = sansCache ? ["--no-cache"] : [];
  durees.fabricant = executer("image du fabricant de systèmes de fichiers", [
    "build",
    "-f",
    "tools/build-reference-image/diskbuilder.Dockerfile",
    "-t",
    ETIQUETTES.fabricant,
    ".",
  ]);
  durees.rootfsDocker = executer("construction du rootfs i386", [
    "build",
    "--platform",
    "linux/386",
    ...cache,
    "-f",
    "tools/build-reference-image/guest.Dockerfile",
    "--target",
    "rootfs",
    "-t",
    ETIQUETTES.rootfs,
    ".",
  ]);
  durees.rootfsDisque = await fabriquerDisque({
    etiquette: ETIQUETTES.rootfs,
    nom: "reference-rootfs",
    type: sources.disk.rootfsFilesystem,
    sousArbre: ".",
  });
  durees.rootfsGzip = await compresserLeRootfs();
}

async function principal() {
  verifier();
  mkdirSync(DOSSIER_ARTEFACTS, { recursive: true });

  /** @type {Record<string, number>} */
  const durees = {};
  const cible = (nom) => options.seulement === null || options.seulement === nom;

  if (cible("firmware")) await recupererMicrologiciels();
  if (cible("rootfs")) await fabriquerLeRootfs(durees, options.sansCache);

  if (cible("precedent")) {
    const debutPrecedent = Date.now();
    await fabriquerLePrecedent(options.tailleApp);
    durees.precedent = Date.now() - debutPrecedent;
  }

  if (cible("app")) {
    // Le disque applicatif unique a disparu : l'application de référence est le PREMIER PAQUET, et
    // elle se fabrique par le MÊME outil qu'une application extérieure (#236, ADR 0041). Un second
    // chemin de fabrication pour la référence aurait divergé au premier correctif — et surtout, il
    // aurait laissé le chemin des applications tierces sans preuve.
    const debutPaquet = Date.now();
    await fabriquerLePaquet(["--taille-donnees", String(options.tailleApp)]);
    durees.paquet = Date.now() - debutPaquet;
  }

  const { chemin, manifeste, cheminDescripteur } = ecrireManifeste();
  if (options.avecInstantane) durees.instantane = fabriquerInstantane(cheminDescripteur);
  afficherLeBilan(chemin, manifeste, durees);
  const disponible = statSync(DOSSIER_ARTEFACTS).isDirectory();
  if (!disponible) echouer("dossier d'artefacts introuvable après construction", 1);
}

function fabriquerInstantane(cheminDescripteur) {
  const debut = Date.now();
  const resultat = spawnSync(
    process.execPath,
    [
      join(dossierOutils, "../instantane-distribue/fabriquer-l-instantane.mjs"),
      "--descripteur",
      cheminDescripteur,
      "--sortie",
      cheminDescripteur,
    ],
    { stdio: "inherit", cwd: RACINE_DEPOT },
  );
  if (resultat.error) throw resultat.error;
  if (resultat.status !== 0) {
    echouer(
      `Échec de la fabrication de l’instantané (${resultat.signal ?? resultat.status}).`,
      resultat.status ?? 1,
    );
  }
  return Date.now() - debut;
}

function afficherLeBilan(chemin, manifeste, durees) {
  console.log(`\n→ manifeste écrit : ${chemin}`);
  for (const artefact of manifeste.artifacts) {
    const mib = (artefact.byteSize / 1024 / 1024).toFixed(1).padStart(8);
    console.log(`   ${artefact.name.padEnd(28)} ${mib} Mio  ${artefact.sha256.slice(0, 16)}…`);
  }
  console.log(`   total : ${(manifeste.totals.byteSize / 1024 / 1024).toFixed(1)} Mio`);

  console.log("\n→ durées mesurées");
  for (const [etape, duree] of Object.entries(durees)) {
    console.log(`   ${etape.padEnd(16)} ${(duree / 1000).toFixed(0)} s`);
  }
}

/**
 * COMPRESSE le rootfs pour le servir (gzip déterministe, #236 T2) sous un nom qui porte l'empreinte
 * de l'image décompressée. Les anciens rootfs servis sont retirés : un seul est cité par le manifeste.
 */
async function compresserLeRootfs() {
  const debut = Date.now();
  const image = join(DOSSIER_ARTEFACTS, "reference-rootfs.ext4");
  const servi = nomServi("reference-rootfs.ext4", empreinte(image));
  for (const ancien of readdirSync(DOSSIER_ARTEFACTS)) {
    if (/^reference-rootfs-[0-9a-f]{8}.ext4.gz$/.test(ancien) && ancien !== servi) {
      rmSync(join(DOSSIER_ARTEFACTS, ancien));
    }
  }
  const mesure = await compresserDeterministe(image, join(DOSSIER_ARTEFACTS, servi));
  console.log(`→ ${servi} : ${(mesure.byteSize / 1024 / 1024).toFixed(1)} Mio servis`);
  return Date.now() - debut;
}

/**
 * FABRIQUE le paquet PRÉCÉDENT (rétention 1, #236 T2) depuis la révision git épinglée par
 * `sources.json` (`paquetPrecedent`) : l'arbre de l'application tel qu'il était, extrait par
 * `git archive` dans un dossier temporaire, puis fabriqué par l'outillage COURANT — le même chemin
 * que n'importe quelle application extérieure.
 */
async function fabriquerLePrecedent(tailleApp) {
  const { ref, chemin, version } = sources.paquetPrecedent;
  const dossier = mkdtempSync(join(tmpdir(), "vault-precedent-"));
  try {
    const archive = spawnSync("git", ["archive", "--format=tar", ref, chemin], {
      cwd: RACINE_DEPOT,
      maxBuffer: 1 << 30,
    });
    if (archive.status !== 0) {
      echouer(`git archive ${ref} ${chemin} a échoué : ${archive.stderr}`, 1);
    }
    const extraction = spawnSync("tar", ["-x"], { cwd: dossier, input: archive.stdout });
    if (extraction.status !== 0) echouer(`extraction du précédent : ${extraction.stderr}`, 1);
    await fabriquerLePaquet([
      "--source",
      join(dossier, chemin),
      "--version",
      version,
      "--taille-donnees",
      String(tailleApp),
      "--precedent",
    ]);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

principal().catch((erreur) => {
  console.error(erreur instanceof Error ? erreur.message : String(erreur));
  process.exit(1);
});
