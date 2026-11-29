// Repère les références littérales à des secrets dans le code entrant dans le paquet.
// Une lecture statique ne permet pas de dire si la variable est obligatoire en production.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nomDeParametreAdmis } from "../../src/vm/parametres-applicatifs.mjs";

const REFERENCE = /\bENV\s*(?:\[\s*|\.fetch\s*\(\s*)["']([A-Z][A-Z0-9_]*)["']/g;
const SENSIBLE = /(?:PASSWORD|PASSWD|SECRET|TOKEN|(?:^|_)KEY(?:_|$))/;
const FOURNIES = new Set(["SECRET_KEY_BASE", "SECRET_KEY_BASE_DUMMY"]);
const FETCH_SANS_DEFAUT =
  /\bENV\s*\.fetch\s*\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)(?!\s*(?:\{|do\b))/g;
const ENVIRONNEMENT_DU_GUEST = new Set([
  "SECRET_KEY_BASE",
  "RAILS_ENV",
  "RACK_ENV",
  "BUNDLE_GEMFILE",
  "BUNDLE_PATH",
  "BUNDLE_FROZEN",
  "BUNDLE_FORCE_RUBY_PLATFORM",
  "VAULT_DATABASE_PATH",
  "VAULT_STORAGE_ROOT",
  "LOG_LEVEL",
  "PORT",
  "TZ",
  "WEB_CONCURRENCY",
  "RAILS_MAX_THREADS",
  "RUBYOPT",
]);

/** Rend les noms et fichiers, jamais les valeurs. La présence n'établit pas que l'usage est obligatoire. */
export function referencesDeSecrets({ source, fichiers }) {
  const references = new Map();
  for (const fichier of fichiers) {
    if (!/\.(?:rb|rake|erb|ya?ml)$/i.test(fichier)) continue;
    const contenu = readFileSync(join(source, fichier), "utf8");
    for (const ligne of contenu.split(/\r?\n/)) {
      if (/^\s*#/.test(ligne)) continue;
      for (const [, nom] of ligne.matchAll(REFERENCE)) {
        if (!SENSIBLE.test(nom) || FOURNIES.has(nom)) continue;
        if (!references.has(nom)) references.set(nom, new Set());
        references.get(nom).add(fichier);
      }
    }
  }
  return [...references].map(([nom, chemins]) => ({ nom, fichiers: [...chemins].sort() }));
}

/** Un fetch sans défaut peut lever une erreur s'il est exécuté ; l'analyse ne prouve pas qu'il le sera. */
export function variablesSansDefaut({ source, fichiers, base }) {
  const references = new Map();
  for (const fichier of fichiers) {
    if (!/\.(?:rb|rake|erb|ya?ml)$/i.test(fichier)) continue;
    if (/^(?:test|spec)\//.test(fichier.replaceAll("\\", "/"))) continue;
    for (const ligne of readFileSync(join(source, fichier), "utf8").split(/\r?\n/)) {
      if (/^\s*#/.test(ligne)) continue;
      for (const [, nom] of ligne.matchAll(FETCH_SANS_DEFAUT)) {
        if (ENVIRONNEMENT_DU_GUEST.has(nom) || (nom === "DATABASE_URL" && base === "postgresql"))
          continue;
        if (!references.has(nom)) references.set(nom, new Set());
        references.get(nom).add(fichier);
      }
    }
  }
  return [...references].map(([nom, chemins]) => ({ nom, fichiers: [...chemins].sort() }));
}

function motDePassePostgresqlRemplace(source, chemin, nom, base) {
  if (base !== "postgresql" || chemin.replaceAll("\\", "/") !== "config/database.yml") return false;
  const lignes = readFileSync(join(source, chemin), "utf8")
    .split(/\r?\n/)
    .filter(
      (ligne) =>
        !/^\s*#/.test(ligne) && [...ligne.matchAll(REFERENCE)].some((match) => match[1] === nom),
    );
  const motDePasse = new RegExp(
    `^\\s*password:\\s*<%=\\s*ENV\\[\\s*["']${nom}["']\\s*\\]\\s*%>\\s*$`,
  );
  return lignes.length > 0 && lignes.every((ligne) => motDePasse.test(ligne));
}

/** Candidats statiques : une référence ne prouve ni son usage en production ni son caractère obligatoire. */
export function detecterParametres({ source, fichiers, base }) {
  const production = fichiers.filter(
    (fichier) => !/^(?:test|spec)\//.test(fichier.replaceAll("\\", "/")),
  );
  const candidats = new Map();
  for (const [type, references] of [
    ["sensible", referencesDeSecrets({ source, fichiers: production })],
    ["sans-defaut", variablesSansDefaut({ source, fichiers: production, base })],
  ]) {
    for (const { nom, fichiers: tousLesChemins } of references) {
      // PostgreSQL reçoit son URL locale ; le mot de passe conventionnel du database.yml n'est pas utilisé.
      const chemins = tousLesChemins.filter(
        (chemin) => !motDePassePostgresqlRemplace(source, chemin, nom, base),
      );
      if (chemins.length === 0) continue;
      if (!candidats.has(nom)) candidats.set(nom, { nom, types: new Set(), fichiers: new Set() });
      const candidat = candidats.get(nom);
      candidat.types.add(type);
      for (const chemin of chemins) candidat.fichiers.add(chemin);
    }
  }
  return [...candidats.values()]
    .map(({ nom, types, fichiers: chemins }) => ({
      nom,
      types: [...types].sort(),
      fichiers: [...chemins].sort(),
      prisEnCharge: nomDeParametreAdmis(nom),
    }))
    .sort((a, b) => a.nom.localeCompare(b.nom));
}
