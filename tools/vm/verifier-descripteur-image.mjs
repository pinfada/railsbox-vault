// Vérifie seulement la forme du futur contrat à partir d'une image expérimentale locale.
import { readFileSync } from "node:fs";
import { construireDescripteurExperimental } from "../paquet/descripteur-experimental.mjs";
import { lireMetadonneesMultibases } from "../paquet/metadonnees-multibases.mjs";

const image = process.argv[2];
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image ?? ""))
  throw new Error("Image expérimentale requise.");
const declaration = await lireMetadonneesMultibases(image);
const base = JSON.parse(
  readFileSync(new URL("../../artifacts/application.json", import.meta.url), "utf8"),
);
delete base.precedent;
base.application.schema = declaration.schemas.primary;
const descripteur = construireDescripteurExperimental(base, declaration);
const nombre = descripteur.application.variables.length;
console.log(
  `Contrat expérimental valide : ${Object.keys(descripteur.application.schemas).length} bases, ${nombre} paramètre${nombre === 1 ? "" : "s"}.`,
);
