// Repère les références littérales à des secrets dans le code entrant dans le paquet.
// Une lecture statique ne permet pas de dire si la variable est obligatoire en production.
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
