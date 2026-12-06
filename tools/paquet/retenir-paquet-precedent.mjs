import { constants } from "node:fs";
import { copyFile, lstat, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { comparerVersions } from "../../src/coquille/dephasage.mjs";
import { validerPaquet } from "./contrat-du-paquet.mjs";
import { mesurerEnFlux } from "./compression.mjs";

/** Retient les octets qui ont installe les coffres, depuis une fabrication precedente. */
export async function retenirPaquetPrecedent({ source, destination, application }) {
  const contrat = JSON.parse(await readFile(join(source, "paquet.json"), "utf8"));
  const anomalies = validerPaquet(contrat);
  if (anomalies.length) throw new Error("Contrat du paquet precedent invalide.");
  if (
    contrat.application.id !== application.id ||
    comparerVersions(contrat.application.version, application.version) >= 0
  ) {
    throw new Error("Le paquet precedent doit etre une version anterieure de la meme application.");
  }
  for (const partie of [contrat.image, contrat.graine]) {
    for (const fichier of [partie, partie.servi]) {
      const nom = fichier.name;
      if (
        typeof nom !== "string" ||
        !nom ||
        basename(nom) !== nom ||
        nom.includes("\\") ||
        nom === "." ||
        nom === ".."
      ) {
        throw new Error("Nom d'artefact precedent invalide.");
      }
      const chemin = join(source, nom);
      if (!(await lstat(chemin)).isFile()) throw new Error(`Artefact precedent refuse : ${nom}.`);
      const mesure = await mesurerEnFlux(chemin);
      if (mesure.sha256 !== fichier.sha256 || mesure.byteSize !== fichier.byteSize)
        throw new Error(`Artefact precedent altere : ${nom}.`);
      await copyFile(chemin, join(destination, nom), constants.COPYFILE_EXCL);
    }
  }
  await writeFile(
    join(destination, "paquet-precedent.json"),
    `${JSON.stringify(contrat, null, 2)}\n`,
    { flag: "wx" },
  );
  return contrat;
}
