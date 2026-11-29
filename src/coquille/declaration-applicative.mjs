import { validerSchemasMultiples } from "../vm/schemas-multiples.mjs";
import { trameDesParametres } from "../vm/parametres-applicatifs.mjs";

/** Valide les données publiques d'un futur contrat multi-bases, sans accepter de valeur secrète. */
export function declarationApplicativeValide(application) {
  if (application === null || typeof application !== "object" || Array.isArray(application))
    return false;
  const { schema, schemas, variables, empreinteInventaire } = application;
  if (
    !validerSchemasMultiples(schemas) ||
    schemas.primary !== schema ||
    !Array.isArray(variables) ||
    typeof empreinteInventaire !== "string" ||
    !/^[a-f0-9]{64}$/.test(empreinteInventaire)
  )
    return false;
  try {
    trameDesParametres(Object.fromEntries(variables.map((nom) => [nom, ""])), variables);
    return true;
  } catch {
    return false;
  }
}
