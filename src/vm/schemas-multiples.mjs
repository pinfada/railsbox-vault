// Comparaison des versions de chaque base Rails. Les appels à Rails et l'écriture de l'intention
// restent à raccorder au protocole de démarrage ; ce module ne modifie aucune donnée.
function comparerSchemas(a, b) {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

const NOM = /^[a-z][a-z0-9_]{0,39}$/;
const VERSION = /^(0|[1-9][0-9]{0,13})$/;

/** Valide une représentation JSON sans prototype ni valeurs inattendues. */
export function validerSchemasMultiples(schemas) {
  if (schemas === null || typeof schemas !== "object" || Array.isArray(schemas)) return false;
  const prototype = Object.getPrototypeOf(schemas);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const entrees = Object.entries(schemas);
  return (
    entrees.length > 0 &&
    entrees.length <= 64 &&
    Object.hasOwn(schemas, "primary") &&
    entrees.every(
      ([nom, version]) => NOM.test(nom) && typeof version === "string" && VERSION.test(version),
    )
  );
}

/**
 * Compare chaque base séparément : un maximum global masquerait une régression secondaire.
 * L'ajout d'une base exige une migration même lorsque son schéma est vide. Une base retirée ou
 * rétrogradée est refusée, y compris lors de la reprise d'une intention interrompue.
 */
export function comparerSchemasMultiples(volume, paquet, intention = null) {
  if (
    !validerSchemasMultiples(volume) ||
    !validerSchemasMultiples(paquet) ||
    (intention !== null && !validerSchemasMultiples(intention))
  )
    return { issue: "invalide" };

  for (const reference of intention === null ? [volume] : [volume, intention]) {
    for (const [nom, version] of Object.entries(reference)) {
      if (!Object.hasOwn(paquet, nom) || comparerSchemas(paquet[nom], version) < 0) {
        return { issue: "anterieur", base: nom };
      }
    }
  }
  const modifiees = Object.keys(paquet).filter(
    (nom) => !Object.hasOwn(volume, nom) || comparerSchemas(paquet[nom], volume[nom]) > 0,
  );
  return {
    issue: modifiees.length > 0 || intention !== null ? "migration" : "identique",
    modifiees,
  };
}
