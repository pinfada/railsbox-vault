// Les BASES SECONDAIRES que la production déclare (#360, ADR 0057).
//
// Le coffre est l'hébergeur : il fournit UNE base durable par application. Les bases `cache`,
// `queue` et `cable` que Rails 8 génère ne portent que de l'infrastructure ; la couche
// `guest/environnement-vault.rb` les retire et remplace leurs coutures par des équivalents locaux.
// Une réplique (`replica: true`) lit les données de la primaire : elle est retirée aussi.
//
// Une base secondaire qui porte de VRAIES données (`analytics`, avec ses migrations) ne peut être ni
// repliée sur la primaire (ses tables s'y mêleraient) ni ignorée (ses données seraient perdues), et
// ni l'un ni l'autre ne doit arriver en silence : la fabrication la REFUSE, avant le premier
// `docker build`. La couche Ruby applique la même règle (`VaultEnvironnement.repliable?`).

import { basesNommeesDeProduction } from "./base-de-donnees.mjs";

/** Les bases d'infrastructure que Rails 8 génère, et que le coffre remplace. */
export const BASES_D_INFRASTRUCTURE = Object.freeze(["cache", "queue", "cable"]);

const FICHIER = "config/database.yml";

/** Une base nommée est-elle repliable sur la primaire ? Même règle que `repliable?` en Ruby. */
function repliable({ nom, migrationsPaths, replica }) {
  if (replica === "true") return true;
  if (!BASES_D_INFRASTRUCTURE.includes(nom)) return false;
  return migrationsPaths === null || migrationsPaths === `db/${nom}_migrate`;
}

/**
 * Le rôle de chaque base nommée de la production : la primaire (`primary`, sinon la première, comme
 * Rails la choisit), les bases repliées sur elle, et les bases refusées.
 *
 * @param {string} databaseYml
 * @returns {{ primaire: string | null, repliees: string[], refusees: string[] }}
 */
export function basesSecondaires(databaseYml) {
  const bases = basesNommeesDeProduction(databaseYml);
  if (bases.length === 0) return { primaire: null, repliees: [], refusees: [] };
  const primaire = (bases.find(({ nom }) => nom === "primary") ?? bases[0]).nom;
  const secondaires = bases.filter(({ nom }) => nom !== primaire);
  return {
    primaire,
    repliees: secondaires.filter(repliable).map(({ nom }) => nom),
    refusees: secondaires.filter((base) => !repliable(base)).map(({ nom }) => nom),
  };
}

/**
 * Les anomalies des bases secondaires, au format du rapport de refus : une par base refusée.
 *
 * @param {{ databaseYml: string | null }} entree contenu de `config/database.yml`, `null` s'il manque
 * @returns {import("./rapport-de-refus.mjs").AnomalieDeLaSource[]}
 */
export function anomaliesDesBasesSecondaires({ databaseYml }) {
  if (databaseYml === null) return [];
  return basesSecondaires(databaseYml).refusees.map((nom) => ({
    code: "base-secondaire-de-donnees",
    fichier: FICHIER,
    quoi: `la production déclare la base « ${nom} » en plus de la base primaire, et ce n'est pas une base cache, queue ou cable de Rails.`,
    pourquoi:
      "le coffre fournit une seule base de données par application. Les bases cache, queue et cable sont remplacées par des équivalents locaux ; une base qui porte des données ne peut pas l'être sans les perdre ou les mélanger à la base primaire.",
    changer: `rangez ces données dans la base primaire (des migrations dans db/migrate), ou retirez la base « ${nom} » de la section production de config/database.yml.`,
  }));
}
