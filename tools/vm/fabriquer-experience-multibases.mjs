// Construction jetable destinée aux essais : l'image obtenue n'est pas un paquet ouvrable.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { examinerLaSource, preparerLArbreDuPaquet } from "../paquet/fabriquer-paquet.mjs";
import { trameDesParametres } from "../../src/vm/parametres-applicatifs.mjs";
import { detecterParametres } from "../paquet/variables-sensibles.mjs";
import { detecterBasesSecondaires } from "../paquet/detection-multibases.mjs";
import {
  lireMetadonneesMultibases,
  verifierMetadonneesMultibases,
} from "../paquet/metadonnees-multibases.mjs";

const [sourceArgument, basesArgument, etiquette, variablesArgument] = process.argv.slice(2);
if (!sourceArgument || !basesArgument || !etiquette)
  throw new Error(
    "Usage : node fabriquer-experience-multibases.mjs <source> <auto ou bases secondaires> <étiquette de test>",
  );
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(etiquette))
  throw new Error("Une étiquette de test railsbox-vault-experience est exigée.");
const source = resolve(sourceArgument);
const identite = examinerLaSource(source, { id: "experience", version: "1.0.0" });
if (identite.base !== "postgresql")
  throw new Error("PostgreSQL est nécessaire pour cette expérience.");
const bases =
  basesArgument === "auto"
    ? detecterBasesSecondaires(readFileSync(join(source, "config/database.yml"), "utf8")).join(",")
    : basesArgument;
if (!bases) throw new Error("Aucune base secondaire détectée pour cette expérience.");
const candidats = detecterParametres({ source, fichiers: identite.fichiers, base: identite.base });
const variables =
  variablesArgument === undefined
    ? candidats.filter((candidat) => candidat.prisEnCharge).map((candidat) => candidat.nom)
    : variablesArgument === ""
      ? []
      : variablesArgument.split(",");
trameDesParametres(Object.fromEntries(variables.map((nom) => [nom, ""])), variables);
if (variablesArgument === undefined && candidats.length > 0) {
  console.log(
    `Références à vérifier (la détection ne prouve pas qu'elles sont obligatoires) : ${candidats.map(({ nom, prisEnCharge }) => `${nom}${prisEnCharge ? "" : " (réservé, non configuré)"}`).join(", ")}.`,
  );
}
const { arbre } = preparerLArbreDuPaquet(source, identite.fichiers);
const fichierIdentifiant = join(arbre, ".vault-experience-image.iid");
try {
  const resultat = spawnSync(
    "docker",
    [
      "build",
      "--platform",
      "linux/386",
      "-f",
      "tools/build-reference-image/guest.Dockerfile",
      "--target",
      "disque-app",
      "--build-context",
      `application=${arbre}`,
      "--build-arg",
      "BASE_DE_DONNEES=postgresql",
      "--build-arg",
      `SCHEMA_DE_L_APPLICATION=${identite.schema}`,
      "--build-arg",
      `VAULT_EXPERIENCE_BASES_SECONDAIRES=${bases}`,
      "--build-arg",
      `VAULT_EXPERIENCE_VARIABLES=${variables.join(",")}`,
      "--iidfile",
      fichierIdentifiant,
      "-t",
      etiquette,
      ".",
    ],
    { stdio: "inherit" },
  );
  if (resultat.error || resultat.status !== 0)
    throw new Error(
      `Construction expérimentale échouée : ${resultat.error?.message ?? resultat.status}`,
    );
  const imageConstruite = readFileSync(fichierIdentifiant, "utf8").trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(imageConstruite))
    throw new Error("Identifiant de l'image construite illisible.");
  const declaration = await lireMetadonneesMultibases(imageConstruite);
  verifierMetadonneesMultibases(declaration, {
    schema: identite.schema,
    bases: bases.split(","),
    variables,
  });
  console.log(
    `Image vérifiée : ${Object.keys(declaration.schemas).length} bases, ${variables.length} paramètres.`,
  );
} finally {
  rmSync(arbre, { recursive: true, force: true });
}
