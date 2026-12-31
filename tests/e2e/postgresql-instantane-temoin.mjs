// Témoin rouge de l'épreuve E4 (#522) : neutralise strictement, dans la copie de travail du job
// (jamais dans le dépôt), les gardes qui écartent un instantané périmé après une écriture validée.
//
// Deux gardes protègent la reprise d'un instantané périmé :
//  1. `src/vm/instantane-de-reprise.mjs` (`confronterLiaison`) : compare la génération validée et
//     l'empreinte de la région d'authentification ;
//  2. `src/vm/v86-buffer-adapter.mjs` (`confronterLiaisonPresentee`) : re-contrôle la génération
//     lorsque v86 restaure l'état du disque (`set_state`).
//
// Chaque remplacement exige exactement UNE occurrence du texte attendu ; zéro ou plusieurs
// occurrences provoquent un échec immédiat afin qu'un témoin obsolète ne passe jamais en silence.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const CIBLE_GENERATION_OUVERTURE = [
  "  if (declaree.generation !== presente.generation) {",
  '    throw ecartDeLiaison("generation", {',
  "      declare: declaree.generation,",
  "      present: presente.generation,",
  "      volume,",
  "    });",
  "  }",
].join("\n");

const CIBLE_REGION_OUVERTURE = [
  "  const empreintes = [",
  '    ["empreinteRegion", declaree.empreinteRegion, presente.empreinteRegion],',
  '    ["empreinteImage", declaree.empreinteImage, presente.empreinteImage],',
  "  ];",
].join("\n");

const REMPLACEMENT_REGION_OUVERTURE = [
  "  const empreintes = [",
  "    // [temoin-e4] comparaison d'empreinteRegion neutralisee dans la copie de travail du job",
  '    ["empreinteImage", declaree.empreinteImage, presente.empreinteImage],',
  "  ];",
].join("\n");

const CIBLE_GENERATION_ADAPTATEUR = [
  "  if (",
  "    volume === liaison.volume &&",
  "    liaison.sequence >= sequence &&",
  "    generation === liaison.generation",
  "  ) {",
].join("\n");

const REMPLACEMENT_GENERATION_ADAPTATEUR = [
  "  if (",
  "    volume === liaison.volume &&",
  "    liaison.sequence >= sequence",
  "    // [temoin-e4] comparaison de generation neutralisee dans la copie de travail du job",
  "  ) {",
].join("\n");

/**
 * Remplace exactement une occurrence de `cible` par `remplacement` dans `texte`.
 * Échoue si le texte attendu est absent ou présent plusieurs fois.
 *
 * @param {string} texte
 * @param {string} cible
 * @param {string} remplacement
 * @param {string} etiquette
 * @returns {string}
 */
export function remplacerStrict(texte, cible, remplacement, etiquette) {
  const morceaux = texte.split(cible);
  const occurrences = morceaux.length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `témoin E4 impossible (${etiquette}) : ${occurrences} occurrence(s) trouvée(s), exactement 1 attendue`,
    );
  }
  return morceaux.join(remplacement);
}

/**
 * Applique les neutralisations du témoin rouge sur les contenus lus en mémoire.
 *
 * @param {{ instantaneDeReprise: string, adaptateur: string }} sources
 * @returns {{ instantaneDeReprise: string, adaptateur: string }}
 */
export function neutraliserGardesInstantanePerime({ instantaneDeReprise, adaptateur }) {
  let ouverture = remplacerStrict(
    instantaneDeReprise,
    CIBLE_GENERATION_OUVERTURE,
    "  // [temoin-e4] comparaison de generation neutralisee dans la copie de travail du job",
    "instantane-de-reprise.mjs:generation",
  );
  ouverture = remplacerStrict(
    ouverture,
    CIBLE_REGION_OUVERTURE,
    REMPLACEMENT_REGION_OUVERTURE,
    "instantane-de-reprise.mjs:empreinteRegion",
  );
  const adaptateurModifie = remplacerStrict(
    adaptateur,
    CIBLE_GENERATION_ADAPTATEUR,
    REMPLACEMENT_GENERATION_ADAPTATEUR,
    "v86-buffer-adapter.mjs:generation",
  );
  return { instantaneDeReprise: ouverture, adaptateur: adaptateurModifie };
}

/**
 * Applique le témoin rouge dans la copie de travail locale (destiné uniquement au job CI
 * exécutant le témoin à la demande).
 *
 * @param {string} [racine]
 */
export function appliquerTemoinDansCopieDeTravail(racine = RACINE) {
  const cheminOuverture = join(racine, "src", "vm", "instantane-de-reprise.mjs");
  const cheminAdaptateur = join(racine, "src", "vm", "v86-buffer-adapter.mjs");
  const resultats = neutraliserGardesInstantanePerime({
    instantaneDeReprise: readFileSync(cheminOuverture, "utf8"),
    adaptateur: readFileSync(cheminAdaptateur, "utf8"),
  });
  writeFileSync(cheminOuverture, resultats.instantaneDeReprise, "utf8");
  writeFileSync(cheminAdaptateur, resultats.adaptateur, "utf8");
}

if (process.argv.includes("--appliquer")) {
  appliquerTemoinDansCopieDeTravail();
  process.stdout.write(
    "[temoin-e4] gardes de génération et de région neutralisées dans la copie de travail.\n",
  );
}
