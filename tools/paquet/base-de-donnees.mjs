// La BASE DE DONNÉES que l'application déclare, lue dans `config/database.yml` (#343, ADR 0056).
//
// L'outil s'adapte à l'application (#272) : une application Rails conventionnelle qui déclare
// `adapter: postgresql` en PRODUCTION reçoit un cluster PostgreSQL préparé sur sa graine, sans
// rien changer à son code ; une application `sqlite3` garde le chemin de l'ADR 0004. C'est la
// production qui décide : un `sqlite3` de développement ne dit rien de ce que le paquet exécutera.
//
// La lecture suit ce que Rails fait du fichier, sur le sous-ensemble YAML que les applications
// écrivent : balises ERB retirées d'abord (elles rendent le fichier non-YAML, principe repris de
// RailsBox, `tools/detect/detect.mjs`), ancres `&nom` et fusions `<<: *nom`, connexion unique ou
// bases NOMMÉES (`primary:`, `cache:`… de Rails 6+). Ce qui ne se lit pas n'est pas deviné : c'est
// un refus, en clair, avant le premier `docker build`.

/** Les moteurs que le guest sait faire tourner. */
export const BASES_PRISES_EN_CHARGE = Object.freeze(["sqlite3", "postgresql"]);

const FICHIER = "config/database.yml";

/**
 * @typedef {{ cle: string, valeur: string, ancre: string | null, alias: string | null,
 *             indentation: number, enfants: Noeud[] }} Noeud
 */

/** Retire l'ERB et les commentaires, sans toucher à l'indentation. */
function lignesUtiles(texte) {
  return texte
    .replace(/<%[\s\S]*?%>/g, "")
    .split(/\r?\n/)
    .map((ligne) => ligne.replace(/(^|\s)#.*$/, "").replace(/\s+$/, ""))
    .filter((ligne) => ligne.trim() !== "");
}

/**
 * Construit l'arbre des clés par l'indentation, et la table des ancres.
 *
 * @param {string} texte
 * @returns {{ racine: Noeud[], ancres: Map<string, Noeud> }}
 */
function arbreDuFichier(texte) {
  const racine = [];
  const ancres = new Map();
  const pile = [{ indentation: -1, enfants: racine }];
  for (const ligne of lignesUtiles(texte)) {
    const entree = ligne.trim().match(/^([A-Za-z0-9_-]+|<<):\s*(.*)$/);
    if (entree === null) continue;
    const indentation = ligne.length - ligne.trimStart().length;
    while (pile.at(-1).indentation >= indentation) pile.pop();
    const [, cle, reste] = entree;
    const ancre = reste.match(/^&(\S+)/)?.[1] ?? null;
    const alias = cle === "<<" ? (reste.match(/^\*(\S+)/)?.[1] ?? null) : null;
    const valeur = ancre === null ? reste.trim().replace(/^["']|["']$/g, "") : "";
    const noeud = { cle, valeur, ancre, alias, indentation, enfants: [] };
    pile.at(-1).enfants.push(noeud);
    pile.push(noeud);
    if (ancre !== null) ancres.set(ancre, noeud);
  }
  return { racine, ancres };
}

/** L'adaptateur effectif d'une connexion : le sien, sinon celui qu'elle fusionne. */
function adaptateurEffectif(noeud, ancres, profondeur = 0) {
  if (profondeur > 8) return null;
  const propre = noeud.enfants.find((enfant) => enfant.cle === "adapter");
  if (propre !== undefined) return propre.valeur === "" ? null : propre.valeur;
  for (const fusion of noeud.enfants.filter((enfant) => enfant.cle === "<<")) {
    const cible = fusion.alias === null ? undefined : ancres.get(fusion.alias);
    const herite = cible === undefined ? null : adaptateurEffectif(cible, ancres, profondeur + 1);
    if (herite !== null) return herite;
  }
  return null;
}

/**
 * Les adaptateurs que la PRODUCTION déclare, sans doublon : un seul pour une connexion unique, un
 * par base nommée sinon. Une base dont l'adaptateur ne se lit pas compte pour `null`.
 *
 * @param {string} databaseYml
 * @returns {(string | null)[]}
 */
export function adaptateursDeProduction(databaseYml) {
  const { racine, ancres } = arbreDuFichier(databaseYml);
  const production = racine.find((noeud) => noeud.cle === "production");
  if (production === undefined) return [];
  const unique = adaptateurEffectif(production, ancres);
  if (unique !== null) return [unique];
  const nommees = production.enfants.filter(
    (enfant) => enfant.cle !== "<<" && enfant.valeur === "" && enfant.enfants.length > 0,
  );
  const adaptateurs = nommees.map((base) => adaptateurEffectif(base, ancres));
  return [...new Set(adaptateurs)];
}

/** La valeur d'une clé d'une connexion : la sienne, sinon celle qu'elle fusionne ; `null` si absente. */
function valeurEffective(noeud, cle, ancres, profondeur = 0) {
  if (profondeur > 8) return null;
  const propre = noeud.enfants.find((enfant) => enfant.cle === cle);
  if (propre !== undefined) return propre.valeur;
  for (const fusion of noeud.enfants.filter((enfant) => enfant.cle === "<<")) {
    const cible = fusion.alias === null ? undefined : ancres.get(fusion.alias);
    const heritee =
      cible === undefined ? null : valeurEffective(cible, cle, ancres, profondeur + 1);
    if (heritee !== null) return heritee;
  }
  return null;
}

/**
 * Les bases NOMMÉES de la production (forme à trois niveaux de Rails 6+), dans l'ordre du fichier,
 * avec ce qui dit leur rôle : `migrations_paths` et `replica`, lus comme l'adaptateur (fusions
 * comprises). Une production à connexion unique n'en a aucune (#360, ADR 0057).
 *
 * @param {string} databaseYml
 * @returns {{ nom: string, migrationsPaths: string | null, replica: string | null }[]}
 */
export function basesNommeesDeProduction(databaseYml) {
  const { racine, ancres } = arbreDuFichier(databaseYml);
  const production = racine.find(({ cle }) => cle === "production");
  if (production === undefined || adaptateurEffectif(production, ancres) !== null) return [];
  return production.enfants
    .filter((enfant) => enfant.cle !== "<<" && enfant.valeur === "" && enfant.enfants.length > 0)
    .map((base) => ({
      nom: base.cle,
      migrationsPaths: valeurEffective(base, "migrations_paths", ancres),
      replica: valeurEffective(base, "replica", ancres),
    }));
}

/** Les gemmes Ruby qui identifient un adaptateur ActiveRecord, et le moteur qu'elles portent. */
const GEMMES_D_ADAPTATEUR = Object.freeze({
  pg: "postgresql",
  sqlite3: "sqlite3",
  mysql2: "mysql2",
  trilogy: "trilogy",
  "activerecord-sqlserver-adapter": "sqlserver",
  "activerecord-oracle_enhanced-adapter": "oracle_enhanced",
});

/** Adaptateurs déclarés dans le `Gemfile` ou, à défaut, dans les specs de `Gemfile.lock`. */
export function adaptateursDuGemfile({ gemfile = null, gemfileLock = null } = {}) {
  const trouves = new Set();
  if (typeof gemfile === "string") {
    for (const brute of gemfile.split(/\r?\n/)) {
      const ligne = brute.replace(/(^|\s)#.*$/, "");
      const m = ligne.match(
        /^\s*gem(?:\s*\(\s*|\s+)["'](pg|sqlite3|mysql2|trilogy|activerecord-(?:sqlserver|oracle_enhanced)-adapter)["']/,
      );
      if (m !== null) trouves.add(GEMMES_D_ADAPTATEUR[m[1]]);
    }
  }
  if (trouves.size === 0 && typeof gemfileLock === "string") {
    for (const ligne of gemfileLock.split(/\r?\n/)) {
      const m = ligne.match(
        /^ {4}(pg|sqlite3|mysql2|trilogy|activerecord-(?:sqlserver|oracle_enhanced)-adapter) \(/,
      );
      if (m !== null) trouves.add(GEMMES_D_ADAPTATEUR[m[1]]);
    }
  }
  return [...trouves];
}

/** Vrai si le nœud déclare une clé `url:` sans déclarer de clé `adapter:` explicite (même ERB). */
function connexionParUrlSeule(noeud, ancres, profondeur = 0) {
  if (profondeur > 8) return false;
  if (noeud.enfants.some((enfant) => enfant.cle === "adapter")) return false;
  if (noeud.enfants.some((enfant) => enfant.cle === "url")) return true;
  for (const fusion of noeud.enfants.filter((enfant) => enfant.cle === "<<")) {
    const cible = fusion.alias === null ? undefined : ancres.get(fusion.alias);
    if (cible !== undefined && connexionParUrlSeule(cible, ancres, profondeur + 1)) return true;
  }
  return false;
}

/**
 * Lorsqu'une production Rails ne porte que `url: <%= ENV["DATABASE_URL"] %>` sans `<<: *default`,
 * reconnaît le moteur de façon univoque depuis la section `default:` du même `config/database.yml`
 * et/ou l'unique gemme de base de données du `Gemfile`. Ne devine jamais si les signaux manquent,
 * sont contradictoires, ou si une clé `adapter:` explicite était illisible (ERB).
 */
function adaptateurDepuisUrl({ databaseYml, gemfile = null, gemfileLock = null }) {
  const { racine, ancres } = arbreDuFichier(databaseYml);
  const production = racine.find(({ cle }) => cle === "production");
  if (production === undefined) return null;
  const nommees = production.enfants.filter(
    (enfant) => enfant.cle !== "<<" && enfant.valeur === "" && enfant.enfants.length > 0,
  );
  const connexions = nommees.length > 0 ? nommees : [production];
  const sansAdaptateur = connexions.filter((c) => adaptateurEffectif(c, ancres) === null);
  if (sansAdaptateur.length === 0) return null;
  if (!sansAdaptateur.every((c) => connexionParUrlSeule(c, ancres))) return null;

  const defaut = racine.find((noeud) => noeud.cle === "default");
  const adaptateurDefaut = defaut === undefined ? null : adaptateurEffectif(defaut, ancres);
  const adaptateursGem = adaptateursDuGemfile({ gemfile, gemfileLock });

  // N'infère que si le Gemfile/Gemfile.lock déclare EXACTEMENT une gemme d'adaptateur (tous groupes
  // confondus) ET que `default:` est d'accord lorsqu'il existe. Tout cas mixte (ex. sqlite3 + pg)
  // ou sans gemme lisible reste refusé plutôt que deviné.
  if (adaptateursGem.length !== 1) return null;
  const infere = adaptateursGem[0];
  if (adaptateurDefaut !== null && adaptateurDefaut !== infere) return null;
  const existants = connexions
    .map((c) => adaptateurEffectif(c, ancres) ?? infere)
    .filter((a) => a !== null);
  return [...new Set(existants)];
}

/** Une anomalie au format du rapport de refus (`rapport-de-refus.mjs`). */
function anomalie(code, quoi, pourquoi, changer) {
  return { code, fichier: FICHIER, quoi, pourquoi, changer };
}

/**
 * La base de l'application, ou le refus qui dit pourquoi elle n'est pas lisible.
 *
 * @param {{ databaseYml: string | null, gemfile?: string | null, gemfileLock?: string | null }} entree
 *   contenu de `config/database.yml` (`null` s'il manque) et, si disponibles, `Gemfile` / `Gemfile.lock`
 * @returns {{ base: "sqlite3" | "postgresql" | null,
 *             anomalies: import("./rapport-de-refus.mjs").AnomalieDeLaSource[] }}
 */
export function baseDeDonneesDeLApplication({ databaseYml, gemfile = null, gemfileLock = null }) {
  if (databaseYml === null) {
    return {
      base: null,
      anomalies: [
        anomalie(
          "base-de-donnees-absente",
          "l'application n'a pas de fichier config/database.yml.",
          "le coffre prépare la base à la fabrication du paquet, et c'est ce fichier qui dit laquelle.",
          "ajoutez le config/database.yml que Rails génère, avec un adaptateur sqlite3 ou postgresql en production.",
        ),
      ],
    };
  }
  const lus = adaptateursDeProduction(databaseYml);
  const adaptateurs =
    lus.length === 0 || lus.includes(null)
      ? (adaptateurDepuisUrl({ databaseYml, gemfile, gemfileLock }) ?? lus)
      : lus;
  const lisibles = adaptateurs.filter((adaptateur) => adaptateur !== null);
  if (lisibles.length === 0 || lisibles.length !== adaptateurs.length) {
    return {
      base: null,
      anomalies: [
        anomalie(
          "base-de-donnees-indeterminee",
          "la section production ne dit pas son adaptateur de façon lisible (absent, ou calculé par ERB).",
          "le coffre ne devine pas le moteur : une base mal choisie ne démarrerait pas, ou pas avec la bonne garantie.",
          "écrivez « adapter: sqlite3 » ou « adapter: postgresql » dans la section production (ou dans la section qu'elle fusionne).",
        ),
      ],
    };
  }
  const inconnus = lisibles.filter((adaptateur) => !BASES_PRISES_EN_CHARGE.includes(adaptateur));
  if (inconnus.length > 0) {
    return {
      base: null,
      anomalies: [
        anomalie(
          "base-de-donnees-non-prise-en-charge",
          `la production utilise ${inconnus.join(", ")}, que le coffre ne sait pas faire tourner.`,
          "le guest n'embarque que SQLite et PostgreSQL ; un autre moteur échouerait au premier démarrage.",
          "utilisez sqlite3 ou postgresql en production pour cette application.",
        ),
      ],
    };
  }
  if (lisibles.length > 1) {
    return {
      base: null,
      anomalies: [
        anomalie(
          "base-de-donnees-mixte",
          `la production mélange plusieurs moteurs (${lisibles.join(", ")}).`,
          "le coffre prépare UN moteur par application, avec sa garantie de durabilité.",
          "utilisez un seul adaptateur pour toutes les bases de production.",
        ),
      ],
    };
  }
  return { base: /** @type {"sqlite3" | "postgresql"} */ (lisibles[0]), anomalies: [] };
}
