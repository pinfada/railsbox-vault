// Assemble une distribution isolée ; ne modifie jamais les artefacts servis par le dépôt.
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import { mesurerEnFlux } from "./compression.mjs";
import {
  descripteurDuPaquetExperimental,
  descripteurDuPaquetStandard,
} from "./descripteur-experimental.mjs";

function nomSimple(nom) {
  if (
    typeof nom !== "string" ||
    !nom ||
    basename(nom) !== nom ||
    nom.includes("\\") ||
    nom === "." ||
    nom === ".."
  )
    throw new Error("Nom d'artefact invalide.");
  return nom;
}

async function mesurerDecompresse(chemin, maximum) {
  const hash = createHash("sha256");
  let byteSize = 0;
  const source = createReadStream(chemin);
  const flux = source.pipe(createGunzip());
  source.on("error", (erreur) => flux.destroy(erreur));
  for await (const bloc of flux) {
    byteSize += bloc.length;
    if (byteSize > maximum) {
      source.destroy();
      flux.destroy();
      throw new Error("Contenu décompressé incohérent : taille excessive.");
    }
    hash.update(bloc);
  }
  return { byteSize, sha256: hash.digest("hex") };
}

/** Le dossier de sortie doit être vide ; aucune publication n'est effectuée. */
export async function assemblerDistributionPaquet({
  dossierPaquet,
  dossierRuntime,
  sortie,
  multibases = false,
}) {
  const paquet = JSON.parse(
    await readFile(
      join(dossierPaquet, multibases ? "paquet-multibases-experimental.json" : "paquet.json"),
      "utf8",
    ),
  );
  const runtime = JSON.parse(
    await readFile(join(dossierRuntime, "runtime-multibases-experimental.json"), "utf8"),
  );
  if (runtime.prefixeDesArtefacts !== "/artifacts/reference-image/")
    throw new Error("Préfixe du runtime incompatible avec la distribution.");
  const descripteur = multibases
    ? descripteurDuPaquetExperimental(runtime, paquet)
    : descripteurDuPaquetStandard(runtime, paquet);
  await mkdir(sortie, { recursive: true });
  if ((await readdir(sortie)).length !== 0)
    throw new Error("Le dossier de distribution doit être vide.");
  const destination = join(sortie, "artifacts", "reference-image");
  await mkdir(destination, { recursive: true });
  const noms = new Set();
  async function copier(dossier, nom, taille, sha256, decompresse = null) {
    nomSimple(nom);
    if (noms.has(nom)) throw new Error("Noms d'artefacts répétés.");
    noms.add(nom);
    const cible = join(destination, nom);
    await copyFile(join(dossier, nom), cible, constants.COPYFILE_EXCL);
    const observe = await mesurerEnFlux(cible);
    if (observe.byteSize !== taille || (sha256 !== null && observe.sha256 !== sha256))
      throw new Error(`Artefact incohérent : ${nom}.`);
    if (decompresse !== null) {
      const contenu = await mesurerDecompresse(cible, decompresse.octets);
      if (contenu.byteSize !== decompresse.octets || contenu.sha256 !== decompresse.sha256)
        throw new Error(`Contenu décompressé incohérent : ${nom}.`);
    }
  }
  await copier(
    dossierRuntime,
    runtime.rootfs.nom,
    runtime.rootfs.transfertOctets,
    null,
    runtime.rootfs,
  );
  for (const role of ["kernel", "initrd", "bios", "vgaBios"]) {
    const attendu = runtime.boot.empreintes[role];
    await copier(dossierRuntime, runtime.boot[role], attendu.octets, attendu.sha256);
  }
  for (const partie of [paquet.image, paquet.graine]) {
    await copier(dossierPaquet, partie.servi.name, partie.servi.byteSize, partie.servi.sha256, {
      octets: partie.byteSize,
      sha256: partie.sha256,
    });
  }
  await writeFile(
    join(sortie, "artifacts", "application.json"),
    `${JSON.stringify(descripteur, null, 2)}\n`,
    { flag: "wx" },
  );
  return descripteur;
}

export function assemblerDistributionMultibases(options) {
  return assemblerDistributionPaquet({ ...options, multibases: true });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dossierPaquet, dossierRuntime, sortie] = process.argv.slice(2);
  if (!dossierPaquet || !dossierRuntime || !sortie)
    throw new Error("Indiquer le paquet, le runtime et le dossier de sortie.");
  await assemblerDistributionMultibases({ dossierPaquet, dossierRuntime, sortie });
  console.log(`Distribution isolée assemblée dans ${resolve(sortie)}.`);
}
