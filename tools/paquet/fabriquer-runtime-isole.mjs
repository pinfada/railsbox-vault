// Construit un runtime d'essai sans modifier les images ou manifestes servis par le dépôt.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { compresserDeterministe, mesurerEnFlux, nomServi } from "./compression.mjs";
import { transfererArchive } from "./transfert-des-images.mjs";
import { telechargerMicrologiciel } from "./micrologiciel.mjs";
import { verifierEpinglage } from "../build-reference-image/verify-pinning.mjs";
import { RACINE_DEPOT } from "./fabriquer-paquet.mjs";

export async function fabriquerRuntimeIsole(sortie, { journalDocker } = {}) {
  if (!sortie) throw new Error("Dossier de sortie isole requis.");
  const dossier = resolve(sortie);
  if (existsSync(dossier) && readdirSync(dossier).length > 0)
    throw new Error("Le dossier de sortie doit être vide.");
  mkdirSync(dossier, { recursive: true });
  const suffixe = randomBytes(12).toString("hex");
  const fabricant = `railsbox-vault-experience:fabricant-${suffixe}`;
  const rootfs = `railsbox-vault-experience:runtime-${suffixe}`;
  const iidFabricant = join(dossier, ".fabricant.iid");
  const iidRootfs = join(dossier, ".runtime.iid");
  let conteneur;
  const sources = JSON.parse(
    readFileSync(join(RACINE_DEPOT, "tools/build-reference-image/sources.json"), "utf8"),
  );
  function docker(args) {
    const resultat = spawnSync("docker", args, {
      cwd: RACINE_DEPOT,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
      ...(journalDocker === undefined ? {} : { stdio: ["ignore", "pipe", journalDocker] }),
    });
    if (journalDocker !== undefined && resultat.stdout) writeSync(journalDocker, resultat.stdout);
    if (resultat.error || resultat.status !== 0)
      throw new Error(`Docker a échoué : ${resultat.error?.message ?? resultat.stderr}`);
    return resultat.stdout.trim();
  }
  function identifiant(fichier) {
    const valeur = readFileSync(fichier, "utf8").trim();
    if (!/^sha256:[a-f0-9]{64}$/.test(valeur)) throw new Error("Identifiant d'image illisible.");
    return valeur;
  }
  try {
    const { anomalies } = verifierEpinglage();
    if (anomalies.length > 0)
      throw new Error(
        `Chaîne de construction non épinglée : ${anomalies.map((a) => a.message).join(" ; ")}`,
      );
    console.log("Construction isolée du fabricant et du runtime…");
    docker([
      "build",
      "-f",
      "tools/build-reference-image/diskbuilder.Dockerfile",
      "-t",
      fabricant,
      "--iidfile",
      iidFabricant,
      ".",
    ]);
    docker([
      "build",
      "--platform",
      "linux/386",
      "-f",
      "tools/build-reference-image/guest.Dockerfile",
      "--target",
      "rootfs",
      "-t",
      rootfs,
      "--iidfile",
      iidRootfs,
      ".",
    ]);
    conteneur = docker(["create", "--platform", "linux/386", identifiant(iidRootfs)]);
    if (!/^[a-f0-9]{64}$/.test(conteneur)) throw new Error("Identifiant de conteneur illisible.");
    const exportation = spawn("docker", ["export", conteneur], {
      stdio: ["ignore", "pipe", journalDocker ?? "inherit"],
    });
    const fabrication = spawn(
      "docker",
      [
        "run",
        "--rm",
        "-i",
        "-v",
        `${dossier}:/sortie`,
        "-e",
        `MARGE_POURCENT=${sources.disk.rootfsMarginPercent}`,
        "-e",
        `MARGE_MIB=${sources.disk.rootfsMarginMiB}`,
        "-e",
        `BLOC=${sources.disk.blockSize}`,
        identifiant(iidFabricant),
        "reference-rootfs",
        sources.disk.rootfsFilesystem,
        ".",
      ],
      { stdio: ["pipe", journalDocker ?? "inherit", journalDocker ?? "inherit"] },
    );
    await transfererArchive(exportation, fabrication);
    const chemin = join(dossier, "reference-rootfs.ext4");
    const original = await mesurerEnFlux(chemin);
    const nom = nomServi("reference-rootfs.ext4", original.sha256);
    await compresserDeterministe(chemin, join(dossier, nom));
    const boot = { bios: "seabios.bin", vgaBios: "vgabios.bin" };
    const sourceBios = join(RACINE_DEPOT, "artifacts/reference-image");
    for (const role of ["bios", "vgaBios"]) {
      const nomBios = boot[role];
      const attendu = sources.firmware.files.find((fichier) => fichier.name === nomBios);
      if (!attendu) throw new Error(`Micrologiciel ${role} non épinglé.`);
      const local = join(sourceBios, nomBios);
      const observe = existsSync(local) ? await mesurerEnFlux(local) : null;
      if (observe?.sha256 === attendu.sha256 && observe.byteSize === attendu.byteSize) {
        copyFileSync(local, join(dossier, nomBios));
      } else {
        console.log(`Téléchargement du micrologiciel ${nomBios}…`);
        const contenu = await telechargerMicrologiciel(attendu);
        writeFileSync(join(dossier, nomBios), contenu);
      }
    }
    console.log(`Runtime isolé prêt : ${nom}, ${original.byteSize} octets.`);
  } finally {
    if (conteneur)
      spawnSync("docker", ["rm", "-f", conteneur], { stdio: "ignore", windowsHide: true });
    for (const etiquette of [fabricant, rootfs])
      spawnSync("docker", ["image", "rm", etiquette], { stdio: "ignore", windowsHide: true });
    for (const fichier of [iidFabricant, iidRootfs]) rmSync(fichier, { force: true });
  }
}
