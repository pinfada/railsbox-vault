// Les moyens d'ouvrir un coffre, tels qu'une personne les nomme, et ce que la révocation retire des
// autres. Extraits de `textes-du-parcours.mjs` (#266 Q3) : les textes ne nomment que les moyens
// RÉELLEMENT présents.

/** Le moyen avec lequel la personne vient d'ouvrir le coffre. */
export const MOYEN_NOMME = Object.freeze({
  phrase: "votre phrase",
  "webauthn-prf": "votre passkey",
  recuperation: "le code de votre feuille",
});

/** Les autres moyens, ceux que la révocation retirerait. */
const AUTRE_NOMME = Object.freeze({
  phrase: "votre phrase",
  "webauthn-prf": "votre passkey",
  recuperation: "vos codes de récupération",
});

/**
 * Ce que la révocation retire : un coffre sans passkey n'entend jamais parler de passkey. `moyens`
 * inconnu : tous les moyens possibles.
 *
 * `moyens` ne porte que des TYPES, dédoublonnés : il ne dit pas combien de feuilles existent. Or le
 * Worker retire tout emplacement sauf celui de la séance (ADR 0026) — l'AUTRE feuille d'un coffre qui
 * en porte deux, quand la séance est ouverte par l'une. `codes`, le compte que la page connaît déjà,
 * le dit : sans lui, la phrase « rien ne sera retiré » serait fausse (relecture de #308). Aucune liste
 * exacte n'est promise : « vos autres codes » dit qu'ils partent, pas lesquels.
 *
 * @param {string} moyen
 * @param {readonly string[] | null} moyens
 * @param {{ codes?: number | null, typesInconnus?: readonly number[] | null,
 *           comptesDesMoyens?: Readonly<Record<string, number>> | null }} [options]
 */
export function lesAutresRetires(
  moyen,
  moyens,
  { codes = null, typesInconnus = null, comptesDesMoyens = null } = {},
) {
  if (
    typesInconnus?.length ||
    comptesDesMoyens?.phrase > 1 ||
    comptesDesMoyens?.["webauthn-prf"] > 1
  )
    return "Tous les autres moyens seront retirés.";
  const presents = Array.isArray(moyens) ? moyens : Object.keys(AUTRE_NOMME);
  const autres = presents.filter((m) => m !== moyen && AUTRE_NOMME[m] !== undefined);
  const autresFeuilles = moyen === "recuperation" && typeof codes === "number" && codes > 1;
  const noms = autres.map((m) => AUTRE_NOMME[m]);
  if (autresFeuilles) noms.push("vos autres codes de récupération");
  if (noms.length === 0) return "Aucun autre moyen n'ouvre ce coffre : rien ne sera retiré.";
  const liste =
    noms.length === 1 ? noms[0] : `${noms.slice(0, -1).join(", ")} et ${noms[noms.length - 1]}`;
  const sujet = liste.charAt(0).toUpperCase() + liste.slice(1);
  const verbe =
    noms.length === 1 && autres[0] !== "recuperation" && !autresFeuilles
      ? "ne fonctionnera"
      : "ne fonctionneront";
  const feuille = autres.includes("recuperation")
    ? " : votre feuille de récupération ne servira plus à rien, créez-en une nouvelle ensuite."
    : moyen === "recuperation"
      ? autresFeuilles
        ? " sur ce coffre : seul le code avec lequel vous venez de l'ouvrir l'ouvrira."
        : " sur ce coffre : seul le code de votre feuille l'ouvrira."
      : ".";
  return `${sujet} ${verbe} plus${feuille}`;
}

const CONSERVE_NOMME = Object.freeze({
  phrase: "votre phrase secrète",
  "webauthn-prf": "votre passkey",
  recuperation: "la feuille avec laquelle vous venez d'ouvrir",
});

function libelleMoyensRetires(type, nombre, autres) {
  if (nombre === 1 && !autres) return CONSERVE_NOMME[type];
  const nom = type === "phrase" ? "phrase secrète" : "passkey";
  if (nombre === 1) return `1 autre ${nom}`;
  return `${nombre}${autres ? " autres" : ""} ${type === "phrase" ? "phrases secrètes" : "passkeys"}`;
}

function libelleFeuillesRetirees(nombre, autres) {
  if (autres) {
    return nombre === 1
      ? "1 autre feuille de récupération"
      : `${nombre} autres feuilles de récupération`;
  }
  return nombre === 1 ? "1 feuille de récupération" : `${nombre} feuilles de récupération`;
}

function libelleInconnus(nombre) {
  return nombre === 1
    ? "1 autre moyen non reconnu par cette version"
    : `${nombre} autres moyens non reconnus par cette version`;
}

/**
 * Liste EXACTE de ce qui est conservé et de ce qui est retiré (#318, ADR 0062), calculée à partir
 * des seules données de l'inventaire normalisé et du moyen d'ouverture (aucun identifiant ni octet).
 * `comptesRetires` et `nombreRetires` coïncident exactement avec `bilanDeRevocation`.
 *
 * @param {string | null} moyen
 * @param {readonly string[] | null} [moyens]
 * @param {{ codes?: number | null, typesInconnus?: readonly number[] | null,
 *           comptesDesMoyens?: Readonly<Record<string, number>> | null }} [options]
 */
export function detailDeRevocation(
  moyen,
  moyens = null,
  { codes = null, typesInconnus = [], comptesDesMoyens = null } = {},
) {
  const conserve = CONSERVE_NOMME[moyen] ?? null;
  if (conserve === null || !Array.isArray(moyens)) {
    return Object.freeze({
      conserve,
      retires: Object.freeze([]),
      comptesRetires: Object.freeze({}),
      nombreRetires: 0,
    });
  }
  const retires = [];
  const comptes = {};
  for (const type of ["phrase", "webauthn-prf"]) {
    const nombre = comptesDesMoyens?.[type] ?? Number(moyens.includes(type));
    const autres = type === moyen;
    const retire = nombre - Number(autres);
    if (retire <= 0) continue;
    retires.push(libelleMoyensRetires(type, retire, autres));
    comptes[type] = retire;
  }
  const totalCodes =
    typeof codes === "number" && codes > 0 ? codes : moyens.includes("recuperation") ? 1 : 0;
  const codesRetires = moyen === "recuperation" ? Math.max(0, totalCodes - 1) : totalCodes;
  if (codesRetires > 0) {
    retires.push(libelleFeuillesRetirees(codesRetires, moyen === "recuperation"));
    comptes.recuperation = codesRetires;
  }
  const inconnus = Array.isArray(typesInconnus) ? typesInconnus : [];
  if (inconnus.length > 0) {
    retires.push(libelleInconnus(inconnus.length));
    for (const t of inconnus) {
      const cle = `type-${t}`;
      comptes[cle] = (comptes[cle] ?? 0) + 1;
    }
  }
  return Object.freeze({
    conserve,
    retires: Object.freeze(retires),
    comptesRetires: Object.freeze(comptes),
    nombreRetires: Object.values(comptes).reduce((total, nombre) => total + nombre, 0),
  });
}
