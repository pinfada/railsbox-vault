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
// dates restent tirés à chaque fabrication ; la comparaison le dit, et ne l'exige pas.
//
// ## Les disques sont appariés par RÔLE, jamais par nom
//
// Un nom porte l'identifiant, la version et l'empreinte de l'application : le découper confondrait
// deux disques. Le manifeste dit quel artefact tient quel rôle ; seuls les rôles de graine sont
// exclus. Un artefact sans rôle connu est comparé sous son nom exact.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Où le manifeste désigne ses artefacts. */
const ROLES = [
  "boot.kernel",
  "boot.initrd",
  "boot.rootfs",
  "boot.paquet",
  "boot.graine",
  "boot.bios",
  "boot.vgaBios",
  "boot.servis.rootfs",
  "boot.servis.paquet",
  "boot.servis.graine",
  "precedent.paquet",
  "precedent.graine",
  "precedent.servis.paquet",
  "precedent.servis.graine",
];

/** Les rôles de graine, courante et précédente, brutes et servies : les seuls non promis. */
const GRAINES = new Set(ROLES.filter((role) => role.endsWith(".graine")));

/** Range les artefacts d'un manifeste sous leur rôle ; ceux qui n'en ont pas, sous leur nom. */
function ranger(manifeste, rang, ecarts) {
  const empreintes = new Map();
  for (const { name, sha256 } of manifeste.artifacts) {
    if (empreintes.has(name)) ecarts.push(`deux artefacts « ${name} » dans le manifeste ${rang}`);
    empreintes.set(name, sha256);
  }
  const disques = new Map();
  const attribues = new Set();
  for (const role of ROLES) {
    const name = role.split(".").reduce((objet, cle) => objet?.[cle], manifeste);
    if (name === undefined || name === null) continue;
    attribues.add(name);
    disques.set(role, { name, sha256: empreintes.get(name) });
  }
  for (const [name, sha256] of empreintes) {
    if (!attribues.has(name)) disques.set(`sans rôle ${name}`, { name, sha256 });
  }
  return disques;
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
  const avant = ranger(premier, 1, ecarts);
  const apres = ranger(second, 2, ecarts);
  if (avant.size === 0) ecarts.push("aucun artefact à comparer");
  for (const role of new Set([...avant.keys(), ...apres.keys()])) {
    const a = avant.get(role);
    const b = apres.get(role);
    const connus = a?.sha256 !== undefined && b?.sha256 !== undefined;
    if (connus && a.sha256 === b.sha256) {
      lignes.push(`identique  ${role}  ${a.name}  ${a.sha256.slice(0, 16)}`);
      continue;
    }
    const detail =
      `${role}  ${(a ?? b).name}  ` +
      `${a?.sha256?.slice(0, 16) ?? "absent"} / ${b?.sha256?.slice(0, 16) ?? "absent"}`;
    if (connus && GRAINES.has(role)) {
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
