import { VERSION_DESCRIPTEUR_EXPERIMENTAL } from "./descripteur-experimental.mjs";
import { FORMAT_MANIFESTE_MULTIBASES, MANIFEST_FORMAT_VERSION } from "../vm/volume-manifest.mjs";

/**
 * Le DESCRIPTEUR DE MANIFESTE que le volume applicatif doit déclarer (`SEC-UPDATE-001`).
 *
 * `minWriter` est la version en cours, le choix le plus strict — c'est celui du banc, et deux
 * chemins qui écrivent le même format n'ont pas à en choisir deux.
 *
 * @param {object} descripteur
 */
export function descripteurDeManifeste(descripteur) {
  const multiple = descripteur.descripteurVersion === VERSION_DESCRIPTEUR_EXPERIMENTAL;
  return {
    ...(multiple
      ? {
          formatVersion: FORMAT_MANIFESTE_MULTIBASES,
          supportedFormat: {
            current: FORMAT_MANIFESTE_MULTIBASES,
            minReadable: MANIFEST_FORMAT_VERSION,
          },
        }
      : {}),
    runtime: {
      version: descripteur.runtime.version,
      artifact: null,
      minWriter: descripteur.runtime.version,
    },
    // Le SCHÉMA de la graine installée (#236 T2, ADR 0042) : un coffre né depuis T2 le dit, et la
    // décision de déphasage n'a rien à déduire pour lui.
    app: {
      id: descripteur.application.id,
      version: descripteur.application.version,
      schema: descripteur.application.schema,
      ...(multiple
        ? {
            schemas: descripteur.application.schemas,
            empreinteInventaire: descripteur.application.empreinteInventaire,
          }
        : {}),
    },
  };
}
