// Vérifie les fichiers d'un paquet expérimental sans le publier ni démarrer le runtime.
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { mesurerEnFlux } from "../paquet/compression.mjs";
import { descripteurDuPaquetExperimental } from "../paquet/descripteur-experimental.mjs";
import { RACINE_DEPOT } from "./boot-reference.mjs";

if (!process.argv[2]) throw new Error("Dossier du paquet expérimental requis.");
const dossier = resolve(process.argv[2]);
const paquet = JSON.parse(
  readFileSync(join(dossier, "paquet-multibases-experimental.json"), "utf8"),
);
const runtime = JSON.parse(readFileSync(join(RACINE_DEPOT, "artifacts/application.json"), "utf8"));
delete runtime.precedent;
const descripteur = descripteurDuPaquetExperimental(runtime, paquet);
for (const partie of [paquet.image, paquet.graine]) {
  for (const fichier of [partie, partie.servi]) {
    if (basename(fichier.name) !== fichier.name || fichier.name.includes("\\"))
      throw new Error("Nom de fichier de paquet invalide.");
    const observe = await mesurerEnFlux(join(dossier, fichier.name));
    if (observe.byteSize !== fichier.byteSize || observe.sha256 !== fichier.sha256)
      throw new Error("Un fichier du paquet ne correspond pas à son contrat.");
  }
}
console.log(
  `Contrat et empreintes valides : ${descripteur.application.id}, ${Object.keys(descripteur.application.schemas).length} bases. Runtime non vérifié.`,
);
