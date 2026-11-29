import { comparerSchemasMultiples, validerSchemasMultiples } from "./schemas-multiples.mjs";

const EMPREINTE = /^[a-f0-9]{64}$/;
const MAX_TRAME = 16384;

/** Prépare uniquement des métadonnées publiques issues du manifeste et du paquet choisis. */
export function construireAncreMigrations({ manifeste, application, miseAJour = false }) {
  const ancien = manifeste === null ? application : manifeste?.app;
  const cible = application;
  if (
    !validerSchemasMultiples(ancien?.schemas) ||
    !validerSchemasMultiples(cible?.schemas) ||
    ancien.schemas.primary !== ancien.schema ||
    cible.schemas.primary !== cible.schema ||
    typeof ancien.empreinteInventaire !== "string" ||
    typeof cible.empreinteInventaire !== "string" ||
    !EMPREINTE.test(ancien.empreinteInventaire) ||
    !EMPREINTE.test(cible.empreinteInventaire) ||
    typeof cible.id !== "string" ||
    ancien.id !== cible.id ||
    typeof miseAJour !== "boolean"
  )
    throw new TypeError("Ancre de migration invalide.");
  const comparaison = comparerSchemasMultiples(ancien.schemas, cible.schemas);
  if (["invalide", "anterieur"].includes(comparaison.issue))
    throw new Error("Cible de migration incompatible.");
  const differente =
    comparaison.issue !== "identique" || ancien.empreinteInventaire !== cible.empreinteInventaire;
  if ((differente || ancien.migration !== undefined) && !miseAJour)
    throw new Error("Migration sans autorisation.");
  if (
    ancien.migration !== undefined &&
    (comparerSchemasMultiples(ancien.migration.schemas, cible.schemas).issue !== "identique" ||
      ancien.migration.schema !== cible.schema ||
      ancien.migration.empreinteInventaire !== cible.empreinteInventaire)
  )
    throw new Error("L'intention du manifeste ne correspond pas à la cible.");
  return {
    schemas: { ...ancien.schemas },
    ...(miseAJour ? { intention: { ...cible.schemas } } : {}),
    empreinteInventaire: ancien.empreinteInventaire,
    empreinteCible: cible.empreinteInventaire,
  };
}

/** Trame série bornée : ni secret ni commande n'y figure. */
export function trameAncreMigrations(ancre) {
  if (
    !ancre ||
    typeof ancre !== "object" ||
    Array.isArray(ancre) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(ancre)) ||
    Object.keys(ancre).some(
      (cle) => !["schemas", "intention", "empreinteInventaire", "empreinteCible"].includes(cle),
    ) ||
    !validerSchemasMultiples(ancre.schemas) ||
    (ancre.intention !== undefined && !validerSchemasMultiples(ancre.intention)) ||
    typeof ancre.empreinteInventaire !== "string" ||
    typeof ancre.empreinteCible !== "string" ||
    !EMPREINTE.test(ancre.empreinteInventaire) ||
    !EMPREINTE.test(ancre.empreinteCible) ||
    (ancre.intention !== undefined &&
      ["invalide", "anterieur"].includes(
        comparerSchemasMultiples(ancre.schemas, ancre.intention).issue,
      )) ||
    (ancre.intention === undefined && ancre.empreinteInventaire !== ancre.empreinteCible)
  )
    throw new TypeError("Ancre de migration invalide.");
  const octets = new TextEncoder().encode(JSON.stringify(ancre));
  if (octets.length > 12000) throw new TypeError("Ancre de migration trop volumineuse.");
  const trame = `@VLA1 ${btoa(Array.from(octets, (octet) => String.fromCharCode(octet)).join(""))}\n`;
  if (trame.length > MAX_TRAME) throw new TypeError("Ancre de migration trop volumineuse.");
  return trame;
}
