import { declarationApplicativeValide } from "./declaration-applicative.mjs";

/** Version de descripteur portant l'inventaire de chaque base et les noms des paramètres. */
export const VERSION_DESCRIPTEUR_MULTIBASES = 4;

/** Refuse les déclarations incomplètes et les mises à jour qui ne sont pas encore prises en charge. */
export function motifDeLaDeclarationMultibases(descripteur) {
  if (!declarationApplicativeValide(descripteur.application))
    return "déclaration applicative multi-bases invalide";
  if (descripteur.precedent !== undefined)
    return "mise à jour multi-bases indisponible : aucun paquet précédent ne peut être déclaré";
  return null;
}
