import { spawnSync } from "node:child_process";
import { empreinteInventaire } from "../../src/vm/empreinte-inventaire.mjs";
import { declarationApplicativeValide } from "../../src/coquille/declaration-applicative.mjs";

const LECTURE =
  'i=JSON.parse(File.read("/app/db/.vault-inventaire.json")); p="/app/db/.vault-variables.json"; puts JSON.generate({inventaire:i,variables:File.exist?(p) ? JSON.parse(File.read(p)) : []})';

/** Lit les métadonnées publiques de l'image fabriquée, sans réseau ni montage du coffre. */
export async function lireMetadonneesMultibases(image, { executer = spawnSync } = {}) {
  if (
    typeof image !== "string" ||
    !/^(?:sha256:[a-f0-9]{64}|[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*)$/.test(image)
  )
    throw new TypeError("Identifiant d'image invalide.");
  const resultat = executer(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--entrypoint",
      "ruby",
      image,
      "-rjson",
      "-e",
      LECTURE,
    ],
    { encoding: "utf8", timeout: 30000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
  );
  if (resultat.error || resultat.status !== 0 || typeof resultat.stdout !== "string")
    throw new Error("Métadonnées multi-bases de l'image illisibles.");
  let contenu;
  try {
    contenu = JSON.parse(resultat.stdout);
  } catch {
    throw new Error("Métadonnées multi-bases de l'image malformées.");
  }
  const { inventaire, variables } = contenu ?? {};
  const empreinte = await empreinteInventaire(inventaire);
  const declaration = {
    schema: inventaire.schemas.primary,
    schemas: inventaire.schemas,
    variables,
    empreinteInventaire: empreinte,
  };
  if (!declarationApplicativeValide(declaration))
    throw new Error("Déclaration multi-bases de l'image invalide.");
  return declaration;
}

/** Vérifie que l'image construite porte exactement les bases et paramètres demandés. */
export function verifierMetadonneesMultibases(declaration, { schema, bases, variables }) {
  const noms = ["primary", ...bases].sort();
  if (
    !declarationApplicativeValide(declaration) ||
    declaration.schema !== schema ||
    JSON.stringify(Object.keys(declaration.schemas).sort()) !== JSON.stringify(noms) ||
    JSON.stringify([...declaration.variables].sort()) !== JSON.stringify([...variables].sort())
  )
    throw new Error("L'image construite ne correspond pas aux bases ou paramètres détectés.");
}
