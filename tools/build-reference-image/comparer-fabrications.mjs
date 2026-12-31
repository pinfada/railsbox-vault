// Compare les manifestes de DEUX fabrications de suite, et échoue si un artefact livré a changé (#212).
//
//   node tools/build-reference-image/comparer-fabrications.mjs <manifeste-1> <manifeste-2>
//
// ## Ce que cette comparaison prouve, et rien de plus
//
// Deux fabrications à la suite, sur la même machine, avec le même cache de couches Docker, rendent
// les mêmes octets.
//
// Elle ne prouve PAS qu'un tiers, plus tard et sans cache, obtiendrait les mêmes : les couches
// seraient reconstruites depuis les dépôts Debian et les gemmes du moment, avec des fichiers datés
// et parfois tirés au hasard à la construction.
//
// ## La graine n'est pas promise
//
// La graine devient le volume de données de l'utilisateur. Son UUID, sa graine de hachage et ses
// dates restent tirés à chaque fabrication ; la comparaison le dit, et ne l'exige pas. Sont exclus les
// seuls NOMS que le manifeste déclare comme graines, courante et précédente, brutes et servies.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Le nom d'un artefact sans le préfixe d'empreinte, qui change avec le contenu. */
export function nomStable(nom) {
  return nom.replace(/-[0-9a-f]{8}(?=\.)/, "");
}

/** Les noms stables des graines que le manifeste déclare. */
function graines({ boot, precedent }) {
  return new Set(
    [boot?.graine, boot?.servis?.graine, precedent?.graine, precedent?.servis?.graine]
      .filter((nom) => nom !== undefined)
      .map(nomStable),
  );
}

/**
 * @param {Record<string, any>} premier manifeste de la première fabrication
 * @param {Record<string, any>} second manifeste de la seconde
 * @returns {{ lignes: string[], ecarts: string[] }}
 */
export function comparerManifestes(premier, second) {
  const lignes = [];
  const ecarts = [];
  if (premier.generatedAt === second.generatedAt) {
    ecarts.push("même horodatage dans les deux manifestes : la seconde fabrication manque");
  }
  const indexer = (manifeste) =>
    new Map(manifeste.artifacts.map((artefact) => [nomStable(artefact.name), artefact.sha256]));
  const avant = indexer(premier);
  const apres = indexer(second);
  if (avant.size === 0) ecarts.push("aucun artefact à comparer");
  const exclus = graines(premier);
  for (const nom of [...new Set([...avant.keys(), ...apres.keys()])].sort()) {
    const a = avant.get(nom);
    const b = apres.get(nom);
    if (a !== undefined && a === b) {
      lignes.push(`identique  ${nom}  ${a.slice(0, 16)}`);
      continue;
    }
    const detail = `${nom}  ${a?.slice(0, 16) ?? "absent"} / ${b?.slice(0, 16) ?? "absent"}`;
    if (exclus.has(nom) && a !== undefined && b !== undefined) {
      lignes.push(`non promis ${detail}  (volume de données de l'utilisateur)`);
    } else {
      ecarts.push(`diffère    ${detail}`);
    }
  }
  return { lignes, ecarts };
}

function principal([premier, second]) {
  if (premier === undefined || second === undefined) {
    console.error("usage : comparer-fabrications.mjs <manifeste-1> <manifeste-2>");
    return 64;
  }
  const lire = (chemin) => JSON.parse(readFileSync(chemin, "utf8"));
  const { lignes, ecarts } = comparerManifestes(lire(premier), lire(second));
  for (const ligne of [...lignes, ...ecarts]) console.log(ligne);
  if (ecarts.length === 0) return 0;
  console.error(
    `::error::deux fabrications de suite diffèrent sur ${ecarts.length} point(s) (#212).`,
  );
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = principal(process.argv.slice(2));
}
