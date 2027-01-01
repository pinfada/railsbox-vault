// Le BANDEAU d'une version refusée (#563, ADR 0059 § 3) : la version servie n'a pas passé la vérification,
// et le coffre utilise la version déjà installée. Il reste affiché tant que cela dure, application
// démarrée comprise, et ne dit JAMAIS « à jour » : l'éditeur a peut-être publié mieux, on ne le sait pas.
//
// Pur, comme le reste du répertoire : le texte est tiré du RELEVÉ de la coquille, la page l'écrit.

import { dateDeLaVersionGardee } from "./accueil-de-la-mise-a-jour.mjs";
import { ISSUES_DU_DEPHASAGE } from "./dephasage.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

/** Ce que l'adresse a proposé, par code de refus : la première phrase du bandeau. */
const REFUS_DITS = Object.freeze({
  [C.distributionNonSignee]:
    "Cette adresse propose une version de l'application qui n'est pas signée par l'éditeur de ce coffre.",
  [C.editeurInattendu]:
    "Cette adresse propose une version de l'application dont l'éditeur ou le numéro de version n'est " +
    "pas celui attendu pour ce coffre.",
  [C.racineDeConfianceDepassee]:
    "Cette adresse propose une version de l'application que cette version de RailsBox Vault, trop " +
    "ancienne, ne peut pas vérifier.",
  [C.applicationAnterieure]:
    "Cette adresse propose une version de l'application que son éditeur a retirée.",
});

const PAS_INSTALLEE = "Elle n'est pas installée.";

/**
 * La version installée, et la date de sa vérification — ou rien. Elle n'est nommée que si l'application
 * tourne, ou si « Démarrer » l'ouvrirait et n'a pas échoué : sinon la phrase promettrait un démarrage.
 */
function versionUtilisee({ application, dephasage, refusee, options }) {
  const tourne = application?.demarree === true;
  const attend = (application ?? null) === null && dephasage?.issue === ISSUES_DU_DEPHASAGE.ouvrir;
  if (!(tourne || attend) || typeof refusee.version !== "string") return "";
  const date = dateDeLaVersionGardee(refusee.rangeLe, options);
  const verifiee = date === null ? "" : `, vérifiée le ${date}`;
  return ` Vous gardez la version déjà installée : ${refusee.version}${verifiee}.`;
}

/**
 * Le texte du bandeau, ou la chaîne vide. L'application démarrée fait foi : elle dit ce qui tourne ;
 * avant elle, le constat du déphasage.
 *
 * @param {{ application?: object | null, dephasage?: object | null }} rapport
 * @param {{ fuseau?: string }} [options]
 */
export function texteDeLaVersionRefusee(rapport, options = {}) {
  const application = rapport?.application;
  const dephasage = rapport?.dephasage;
  const source = application?.demarree === true ? application : dephasage;
  const refusee = source?.distributionRefusee ?? null;
  if (refusee === null) return "";
  const dit = REFUS_DITS[refusee.code] ?? REFUS_DITS[C.distributionNonSignee];
  return `${dit} ${PAS_INSTALLEE}${versionUtilisee({ application, dephasage, refusee, options })}`;
}
