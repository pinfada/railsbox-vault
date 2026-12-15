// Les VARIABLES D'ENVIRONNEMENT exigées au démarrage en production, détectées AVANT Docker.
//
// Une application Rails peut exiger une variable propre (ex. une clé de chiffrement de données
// métier dans `config/initializers/validate_encryption_key.rb` ou `ENV.fetch("MA_CLE")` sans
// repli). Sans déclaration dans `vault-app.json` (`parametres`, ADR 0060), la construction échoue
// tardivement au milieu de Docker, et l'application ne peut pas démarrer dans le coffre.
//
// Ce garde rapporte chaque variable requise non déclarée EN UNE SEULE PASSE avec les autres gardes
// de la source, et indique la déclaration exacte à poser dans `vault-app.json`.

import { declarationParametresValide } from "../../src/vm/parametres-applicatifs.mjs";

const CODE = "variable-requise-non-declaree";

/** Variables fournies par le coffre, Rails ou le système : jamais à déclarer dans vault-app.json. */
const FOURNIES_PAR_LE_COFFRE = new Set([
  "RAILS_ENV",
  "RACK_ENV",
  "SECRET_KEY_BASE",
  "SECRET_KEY_BASE_DUMMY",
  "PRECOMPILING_ASSETS",
  "DATABASE_URL",
  "PORT",
  "TZ",
  "LOG_LEVEL",
  "WEB_CONCURRENCY",
  "RAILS_MAX_THREADS",
  "NOKOGIRI_USE_SYSTEM_LIBRARIES",
  "LANG",
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "PWD",
  "TMPDIR",
  "CI",
  "RAILS_LOG_LEVEL",
  "RAILS_SERVE_STATIC_FILES",
  "RAILS_LOG_TO_STDOUT",
  "SOLID_QUEUE_IN_PUMA",
  "JOB_CONCURRENCY",
  "PIDFILE",
  "BINDING",
  "MALLOC_ARENA_MAX",
  "RUBY_YJIT_ENABLE",
]);

const PREFIXES_FOURNIS = Object.freeze(["VAULT_", "BUNDLE_", "RUBY_", "GEM_"]);

const ENV_FETCH_SANS_REPLI =
  /\bENV\.fetch\(\s*(["'])([A-Z][A-Z0-9_]{1,63})\1\s*\)(?!\s*(?:\{|do\b|\|\|))/g;
const ENV_INDEX_OU_FETCH = /\bENV(?:\[\s*|\.\s*fetch\(\s*)(["'])([A-Z][A-Z0-9_]{1,63})\1/g;
const COMMENTAIRE_RUBY = /^\s*#/;
const LEVE_ERREUR = /\braise\b/;
const SAUT_CONDITIONNEL_ENV = /^\s*(?:return|next)\s+if\b.*\bENV(?:\[|\.fetch\()/;

function estConfigProductionRuby(chemin) {
  return (
    chemin.startsWith("config/") &&
    chemin.endsWith(".rb") &&
    chemin !== "config/environments/development.rb" &&
    chemin !== "config/environments/test.rb"
  );
}

function estFournieParLeCoffre(nom) {
  return (
    FOURNIES_PAR_LE_COFFRE.has(nom) || PREFIXES_FOURNIS.some((prefixe) => nom.startsWith(prefixe))
  );
}

function sansCommentaireDeFin(ligne) {
  let guillemet = null;
  for (let i = 0; i < ligne.length; i += 1) {
    const ch = ligne[i];
    if (guillemet !== null) {
      if (ch === "\\" && i + 1 < ligne.length) i += 1;
      else if (ch === guillemet) guillemet = null;
    } else if (ch === '"' || ch === "'") {
      guillemet = ch;
    } else if (ch === "#") {
      return ligne.slice(0, i);
    }
  }
  return ligne;
}

function lignesQuiLevent(lignes) {
  const rangs = [];
  lignes.forEach((ligne, index) => {
    if (!COMMENTAIRE_RUBY.test(ligne) && LEVE_ERREUR.test(sansCommentaireDeFin(ligne))) {
      rangs.push(index);
    }
  });
  return rangs;
}

function procheDUnRaise(index, rangsRaise, estInitialiseur) {
  if (rangsRaise.length === 0) return false;
  if (estInitialiseur) return true;
  return rangsRaise.some((rang) => Math.abs(rang - index) <= 3);
}

function constatDeVariable(fichier, ligne, nom) {
  const declarable = declarationParametresValide([{ nom, mode: "genere" }]);
  const changer = declarable
    ? `déclarez « ${nom} » dans vault-app.json à la racine de l'application : ` +
      `pour un secret propre à chaque coffre (généré localement et chiffré dans le coffre, ADR 0060), ` +
      `"parametres": [{ "nom": "${nom}", "mode": "genere" }] ; ` +
      `pour une valeur externe fournie par l'utilisateur, ` +
      `"parametres": [{ "nom": "${nom}", "mode": "fourni", "libelle": "Description lisible" }].`
    : `« ${nom} » est une variable réservée que le coffre ne peut pas injecter via vault-app.json : ` +
      "retirez cette exigence au démarrage (le coffre fournit déjà SECRET_KEY_BASE et DATABASE_URL).";
  return {
    code: CODE,
    fichier,
    ligne,
    variable: nom,
    quoi: `ligne ${ligne} : l'application exige la variable d'environnement « ${nom} » en production, absente de vault-app.json.`,
    pourquoi:
      "aucun secret propre à l'application n'est embarqué dans le paquet public ; sans déclaration " +
      "explicite, le coffre n'injecte pas cette variable et la fabrication ou le démarrage échoue.",
    changer,
  };
}

/**
 * Détecte dans un fichier Ruby de `config/` les variables d'environnement exigées en production
 * et non déclarées dans `vault-app.json`.
 *
 * @param {{ chemin: string, contenu: string, declarees?: ReadonlySet<string> }} entree
 */
export function variablesRequisesDuFichier({ chemin, contenu, declarees = new Set() }) {
  const relatif = String(chemin).replaceAll("\\", "/");
  if (!estConfigProductionRuby(relatif)) return [];
  const lignes = String(contenu).split(/\r?\n/);
  const rangsRaise = lignesQuiLevent(lignes);
  const estInitialiseur = relatif.startsWith("config/initializers/");
  const vues = new Set();
  const constats = [];

  const retenir = (nom, rang) => {
    if (estFournieParLeCoffre(nom) || declarees.has(nom) || vues.has(nom)) return;
    vues.add(nom);
    constats.push(constatDeVariable(relatif, rang, nom));
  };

  lignes.forEach((brute, index) => {
    if (COMMENTAIRE_RUBY.test(brute)) return;
    const ligne = sansCommentaireDeFin(brute);
    for (const [, , nom] of ligne.matchAll(ENV_FETCH_SANS_REPLI)) retenir(nom, index + 1);
    if (!procheDUnRaise(index, rangsRaise, estInitialiseur)) return;
    if (SAUT_CONDITIONNEL_ENV.test(ligne)) return;
    for (const [, , nom] of ligne.matchAll(ENV_INDEX_OU_FETCH)) retenir(nom, index + 1);
  });

  return constats;
}

/**
 * Variables requises non déclarées sur l'ensemble des fichiers retenus de la source.
 *
 * @param {{ fichiers: readonly string[], lire: (relatif: string) => string,
 *           vaultApp?: Record<string, any> | null }} entree
 */
export function variablesRequisesNonDeclarees({ fichiers, lire, vaultApp = null }) {
  const declarees = new Set(
    (Array.isArray(vaultApp?.parametres) ? vaultApp.parametres : [])
      .map((entree) => entree?.nom)
      .filter((nom) => typeof nom === "string"),
  );
  const vuesGlobales = new Set();
  const constats = [];
  for (const relatif of fichiers) {
    if (!estConfigProductionRuby(relatif)) continue;
    for (const constat of variablesRequisesDuFichier({
      chemin: relatif,
      contenu: lire(relatif),
      declarees,
    })) {
      if (vuesGlobales.has(constat.variable)) continue;
      vuesGlobales.add(constat.variable);
      constats.push(constat);
    }
  }
  return constats;
}
