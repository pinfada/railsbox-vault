// Plan en mémoire uniquement : l'appelant doit le persister sur le volume chiffré avant usage.
const INTERDITS = new Set([
  "PATH",
  "HOME",
  "SHELL",
  "ENV",
  "BASH_ENV",
  "RUBYOPT",
  "RUBYLIB",
  "GEM_HOME",
  "GEM_PATH",
  "DATABASE_URL",
  "SECRET_KEY_BASE",
  "PORT",
  "PYTHONPATH",
  "PYTHONHOME",
]);
const PREFIXES = [
  "VAULT_",
  "LD_",
  "DYLD_",
  "BUNDLE_",
  "PG",
  "RUBY_",
  "RAILS_",
  "GEM_",
  "PYTHON",
  "OPENSSL_",
];

function nomAdmis(nom) {
  return (
    typeof nom === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(nom) &&
    !INTERDITS.has(nom) &&
    !PREFIXES.some((prefixe) => nom.startsWith(prefixe)) &&
    !nom.endsWith("_DATABASE_URL")
  );
}

function objetSimple(objet) {
  return (
    objet !== null &&
    typeof objet === "object" &&
    !Array.isArray(objet) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(objet))
  );
}

function valeurAdmise(valeur) {
  return (
    typeof valeur === "string" &&
    valeur.isWellFormed() &&
    !valeur.includes("\0") &&
    new TextEncoder().encode(valeur).length <= 4096
  );
}

function tirerSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (octet) =>
    octet.toString(16).padStart(2, "0"),
  ).join("");
}

function verifierDeclarations(declarations) {
  const parNom = new Map();
  for (const declaration of declarations) {
    if (
      !objetSimple(declaration) ||
      !nomAdmis(declaration.nom) ||
      parNom.has(declaration.nom) ||
      !["genere", "fourni"].includes(declaration.mode)
    )
      throw new TypeError("Déclaration invalide.");
    const cles = Object.keys(declaration).sort().join(",");
    if (
      declaration.mode === "genere"
        ? cles !== "mode,nom"
        : cles !== "libelle,mode,nom" ||
          typeof declaration.libelle !== "string" ||
          declaration.libelle.trim().length < 3 ||
          declaration.libelle.length > 120 ||
          declaration.libelle === declaration.nom ||
          [...declaration.libelle].some((caractere) => {
            const code = caractere.codePointAt(0);
            return code < 32 || code === 127;
          })
    ) {
      throw new TypeError("Déclaration invalide.");
    }
    parNom.set(declaration.nom, declaration);
  }
  return parNom;
}

/** Contrôle la déclaration publique sans tirer de secret. */
export function declarationParametresValide(declarations) {
  if (!Array.isArray(declarations) || declarations.length < 1 || declarations.length > 32)
    return false;
  try {
    verifierDeclarations(declarations);
    return true;
  } catch {
    return false;
  }
}

/** Planifie sans E/S : aucune valeur n'est durable tant que l'appelant ne l'a pas enregistrée. */
export function preparerParametres(declarations, existants, saisies, tirer = tirerSecret) {
  if (
    !Array.isArray(declarations) ||
    declarations.length > 32 ||
    !objetSimple(existants) ||
    !objetSimple(saisies) ||
    typeof tirer !== "function"
  )
    throw new TypeError("Paramètres invalides.");
  const parNom = verifierDeclarations(declarations);
  if (
    Object.keys(existants).length > 128 ||
    Object.entries(existants).some(
      ([nom, valeur]) => !nomAdmis(nom) || !valeurAdmise(valeur) || valeur.length === 0,
    )
  )
    throw new TypeError("Valeurs conservées invalides.");
  if (
    Object.entries(saisies).some(
      ([nom, valeur]) => parNom.get(nom)?.mode !== "fourni" || !valeurAdmise(valeur),
    )
  )
    throw new TypeError("Saisie invalide.");
  const valeurs = { ...existants };
  const demandes = [];
  for (const { nom, mode, libelle } of declarations) {
    if (mode === "genere" && !Object.hasOwn(valeurs, nom)) {
      const secret = tirer();
      if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret))
        throw new Error("Tirage invalide.");
      valeurs[nom] = secret;
    } else if (mode === "fourni") {
      if (saisies[nom]) valeurs[nom] = saisies[nom];
      if (!Object.hasOwn(valeurs, nom)) demandes.push({ nom, libelle });
    }
  }
  return { valeurs, demandes };
}
