// Fabrique dans un nouvel arbre local les images et les deux arbres de publication.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync } from "node:fs";
import { join } from "node:path";
import { ecrireManifeste } from "../build-reference-image/manifest.mjs";
import { fabriquerLePaquet, RACINE_DEPOT } from "./fabriquer-paquet.mjs";
import { fabriquerRuntimeIsole } from "./fabriquer-runtime-isole.mjs";
import { retenirPaquetPrecedent } from "./retenir-paquet-precedent.mjs";

function publier(image, sortie) {
  return new Promise((resoudre, rejeter) => {
    const enfant = spawn(
      process.execPath,
      ["tools/publier.mjs", "--avec-image", "--racine-image", image, "--sortie", sortie],
      { cwd: RACINE_DEPOT, stdio: "inherit", windowsHide: true },
    );
    enfant.once("error", rejeter);
    enfant.once("close", (code, signal) => {
      if (code === 0) resoudre();
      else rejeter(new Error(`Publication interrompue (${signal ?? code}).`));
    });
  });
}

/** La source doit deja etre verifiee ; le dossier resultat est toujours nouveau. */
export async function fabriquerDistributionGit({ source, identite, precedent = null }) {
  const parent = join(RACINE_DEPOT, "artifacts", "paquets");
  mkdirSync(parent, { recursive: true });
  const racine = mkdtempSync(join(parent, "fabrication-"));
  const image = join(racine, "image");
  const artefacts = join(image, "artifacts", "reference-image");
  const sortie = join(racine, "publication");
  mkdirSync(join(image, "artifacts"), { recursive: true });
  const journal = join(racine, "fabrication.log");
  const journalDocker = openSync(journal, "wx");
  console.log(`Journal complet : ${journal}`);
  try {
    console.log("Construction du runtime...");
    await fabriquerRuntimeIsole(artefacts, { journalDocker });
    if (precedent !== null)
      await retenirPaquetPrecedent({
        source: precedent,
        destination: artefacts,
        application: identite,
      });
    const suffixe = randomBytes(12).toString("hex");
    console.log("Construction du paquet...");
    const etiquettePaquet = `railsbox-vault-import:paquet-${suffixe}`;
    const etiquetteFabricant = `railsbox-vault-import:fabricant-${suffixe}`;
    try {
      await fabriquerLePaquet(
        ["--source", source, "--id", identite.id, "--version", identite.version],
        { dossierArtefacts: artefacts, etiquettePaquet, etiquetteFabricant, journalDocker },
      );
    } finally {
      for (const etiquette of [etiquettePaquet, etiquetteFabricant])
        spawnSync("docker", ["image", "rm", etiquette], { stdio: "ignore", windowsHide: true });
    }
  } finally {
    closeSync(journalDocker);
  }
  console.log("Verification du manifeste...");
  ecrireManifeste({
    dossierArtefacts: artefacts,
    chemin: join(image, "manifest.json"),
    cheminDescripteur: join(image, "artifacts", "application.json"),
  });
  console.log("Assemblage de la publication...");
  await publier(image, sortie);
  return { racine, image, sortie, journal };
}
