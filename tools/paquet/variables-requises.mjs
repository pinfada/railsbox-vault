// Les VARIABLES D'ENVIRONNEMENT exigées au démarrage en production, détectées AVANT Docker.
//
// Une application Rails peut exiger une variable propre (ex. une clé de chiffrement de données
// métier dans `config/initializers/validate_encryption_key.rb` ou `ENV.fetch("MA_CLE")` sans
// repli). Sans déclaration dans `vault-app.json` (`parametres`, ADR 0060), la construction échoue
// tardivement au milieu de Docker, et l'application ne peut pas démarrer dans le coffre.
//
// Ce garde ne lit que les fichiers de `config/` réellement chargés au démarrage en production,
// rapporte chaque variable requise non déclarée EN UNE SEULE PASSE avec les autres gardes de la
// source, et indique la déclaration exacte à poser dans `vault-app.json`.

import { declarationParametresValide } from "../../src/vm/parametres-applicatifs.mjs";

const CODE = "variable-requise-non-declaree";

/** Fichiers Ruby de `config/` chargés au démarrage en production (jamais deploy/staging/schedule). */
const FICHIERS_DEMARRAGE = new Set([
  "config/application.rb",
  "config/boot.rb",
  "config/environment.rb",
  "config/environments/production.rb",
  "config/puma.rb",
]);

/** Variables réellement fournies par `env.sh`, le guest ou le système. */
const FOURNIES_PAR_LE_COFFRE = new Set([
  "RAILS_ENV",
  "RACK_ENV",
  "SECRET_KEY_BASE",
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
]);

/** Drapeaux de fabrication posés pendant la construction du paquet, jamais des secrets requis. */
const DRAPEAUX_DE_FABRICATION = new Set(["PRECOMPILING_ASSETS", "SECRET_KEY_BASE_DUMMY"]);

const PREFIXES_FOURNIS = Object.freeze(["VAULT_", "BUNDLE_", "RUBY_", "GEM_"]);

const ENV_FETCH_SANS_REPLI =
  /\bENV\.fetch(?:\(\s*(["'])([A-Z][A-Z0-9_]{1,63})\1\s*\)|\s+(["'])([A-Z][A-Z0-9_]{1,63})\3)(?!\s*(?:,|\{|do\b|\|\|))/g;
const ENV_LECTURE_SANS_AFFECTATION =
  /\bENV\[\s*(["'])([A-Z][A-Z0-9_]{1,63})\1\s*\](?!\s*(?:\|\|=?|=(?![=~>])))/g;
const ENV_FETCH_VIDE = /\bENV\.fetch\(\s*(["'])([A-Z][A-Z0-9_]{1,63})\1\s*,\s*(?:""|''|nil)\s*\)/g;
const COMMENTAIRE_RUBY = /^\s*#/;
const LEVE_ERREUR = /\braise\b/;
const SAUT_CONDITIONNEL_ENV = /^\s*(?:return|next)\s+(?:if|unless)\b.*\bENV(?:\[|\.fetch\b)/;

function estConfigProductionRuby(chemin) {
  return (
    FICHIERS_DEMARRAGE.has(chemin) ||
    (chemin.startsWith("config/initializers/") && chemin.endsWith(".rb"))
  );
}

function estDejaFournie(nom) {
  return (
    FOURNIES_PAR_LE_COFFRE.has(nom) ||
    DRAPEAUX_DE_FABRICATION.has(nom) ||
    PREFIXES_FOURNIS.some((prefixe) => nom.startsWith(prefixe))
  );
}

function decouperLigneRuby(ligne) {
  let guillemet = null;
  let sansCommentaire = ligne;
  let sansChaines = "";
  for (let i = 0; i < ligne.length; i += 1) {
    const ch = ligne[i];
    if (guillemet !== null) {
      if (ch === "\\" && i + 1 < ligne.length) i += 1;
      else if (ch === guillemet) guillemet = null;
    } else if (ch === '"' || ch === "'") {
      guillemet = ch;
      sansChaines += " ";
    } else if (ch === "#") {
      sansCommentaire = ligne.slice(0, i);
      break;
    } else {
      sansChaines += ch;
    }
  }
  return { sansCommentaire, sansChaines };
}

function lignesQuiLevent(lignes) {
  const rangs = [];
  lignes.forEach((ligne, index) => {
    if (COMMENTAIRE_RUBY.test(ligne)) return;
    if (LEVE_ERREUR.test(decouperLigneRuby(ligne).sansChaines)) rangs.push(index);
  });
  return rangs;
}

function procheDUnRaise(index, rangsRaise) {
  return rangsRaise.some((rang) => Math.abs(rang - index) <= 3);
}

function constatDeVariable(fichier, ligne, nom) {
  const declarable = declarationParametresValide([{ nom, mode: "genere" }]);
  const changer = declarable
    ? `déclarez « ${nom} » dans vault-app.json à la racine de l'application : ` +
      `pour un secret propre à chaque coffre (généré localement et chiffré dans le coffre au démarrage, ADR 0060), ` +
      `"parametres": [{ "nom": "${nom}", "mode": "genere" }] ; ` +
      `pour une valeur externe fournie par l'utilisateur, ` +
      `"parametres": [{ "nom": "${nom}", "mode": "fourni", "libelle": "Description lisible" }]. ` +
      "Note : la déclaration fournit la variable dans le coffre au démarrage ; un initialiseur qui " +
      "échoue aussi pendant `db:prepare` au build doit tolérer l'absence de valeur à la fabrication."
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
 * Détecte dans un fichier Ruby chargé au démarrage en production les variables d'environnement
 * exigées et non déclarées dans `vault-app.json`.
 *
 * @param {{ chemin: string, contenu: string, declarees?: ReadonlySet<string> }} entree
 */
export function variablesRequisesDuFichier({ chemin, contenu, declarees = new Set() }) {
  const relatif = String(chemin).replaceAll("\\", "/");
  if (!estConfigProductionRuby(relatif)) return [];
  const lignes = String(contenu).split(/\r?\n/);
  const rangsRaise = lignesQuiLevent(lignes);
  const vues = new Set();
  const constats = [];

  const retenir = (nom, rang) => {
    if (estDejaFournie(nom) || declarees.has(nom) || vues.has(nom)) return;
    vues.add(nom);
    constats.push(constatDeVariable(relatif, rang, nom));
  };

  lignes.forEach((brute, index) => {
    if (COMMENTAIRE_RUBY.test(brute)) return;
    const { sansCommentaire } = decouperLigneRuby(brute);
    for (const match of sansCommentaire.matchAll(ENV_FETCH_SANS_REPLI)) {
      retenir(match[2] ?? match[4], index + 1);
    }
    if (!procheDUnRaise(index, rangsRaise)) return;
    if (SAUT_CONDITIONNEL_ENV.test(sansCommentaire)) return;
    for (const [, , nom] of sansCommentaire.matchAll(ENV_LECTURE_SANS_AFFECTATION)) {
      retenir(nom, index + 1);
    }
    for (const [, , nom] of sansCommentaire.matchAll(ENV_FETCH_VIDE)) retenir(nom, index + 1);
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
