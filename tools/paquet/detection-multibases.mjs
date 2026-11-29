import { connexionsDeProduction } from "./base-de-donnees.mjs";

/** Détecte les connexions nommées sans supposer le nom de l'application. */
export function detecterBasesSecondaires(databaseYml) {
  if (typeof databaseYml !== "string") throw new TypeError("Configuration de base absente.");
  const noms = connexionsDeProduction(databaseYml);
  if (noms.length === 0) return [];
  if (
    noms.length > 64 ||
    !noms.includes("primary") ||
    new Set(noms).size !== noms.length ||
    noms.some((nom) => !/^[a-z][a-z0-9_]{0,39}$/.test(nom))
  ) {
    throw new Error(
      "Les noms des bases de production ne peuvent pas être préparés automatiquement.",
    );
  }
  return noms.filter((nom) => nom !== "primary").sort();
}
