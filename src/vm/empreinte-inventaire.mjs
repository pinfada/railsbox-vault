import { validerSchemasMultiples } from "./schemas-multiples.mjs";

/** Canonise les historiques des bases, sans dépendre de l'ordre du JSON reçu. */
export function canoniserInventaire(inventaire) {
  const { schemas, migrations } = inventaire ?? {};
  if (
    !validerSchemasMultiples(schemas) ||
    migrations === null ||
    typeof migrations !== "object" ||
    Array.isArray(migrations)
  )
    throw new TypeError("Inventaire des migrations invalide.");
  const noms = Object.keys(schemas).sort();
  if (JSON.stringify(noms) !== JSON.stringify(Object.keys(migrations).sort()))
    throw new TypeError("Bases de l'inventaire incohérentes.");
  const version = /^[1-9][0-9]{0,13}$/;
  const resultat = {};
  for (const nom of noms) {
    const valeurs = migrations[nom];
    if (
      !Array.isArray(valeurs) ||
      valeurs.length > 10000 ||
      new Set(valeurs).size !== valeurs.length ||
      !valeurs.every((valeur) => typeof valeur === "string" && version.test(valeur))
    )
      throw new TypeError("Historique des migrations invalide.");
    const maximum = valeurs.reduce(
      (a, b) => (a.length > b.length || (a.length === b.length && a > b) ? a : b),
      "0",
    );
    if (maximum !== schemas[nom]) throw new TypeError("Schéma incohérent avec les migrations.");
    resultat[nom] = [...valeurs].sort();
  }
  return JSON.stringify(resultat);
}

/** Empreinte publique de l'historique complet, à lier à un manifeste de confiance. */
export async function empreinteInventaire(inventaire) {
  const octets = new TextEncoder().encode(canoniserInventaire(inventaire));
  const hache = new Uint8Array(await crypto.subtle.digest("SHA-256", octets));
  return [...hache].map((octet) => octet.toString(16).padStart(2, "0")).join("");
}
