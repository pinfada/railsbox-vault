// Encodage du protocole expérimental de paramètres ; ne journalise jamais les valeurs.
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

export function nomDeParametreAdmis(nom) {
  return (
    typeof nom === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/.test(nom) &&
    !INTERDITS.has(nom) &&
    !PREFIXES.some((prefixe) => nom.startsWith(prefixe)) &&
    !nom.endsWith("_DATABASE_URL")
  );
}

/** Construit une trame destinée au guest, sans interpoler les valeurs dans une commande. */
export function trameDesParametres(valeurs, autorises) {
  if (
    !Array.isArray(autorises) ||
    autorises.length > 32 ||
    !autorises.every(nomDeParametreAdmis) ||
    new Set(autorises).size !== autorises.length
  )
    throw new TypeError("Déclaration de paramètres invalide.");
  if (
    valeurs === null ||
    typeof valeurs !== "object" ||
    Array.isArray(valeurs) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(valeurs))
  )
    throw new TypeError("Paramètres invalides.");
  const noms = Object.keys(valeurs);
  if (noms.length !== autorises.length || !noms.every((nom) => autorises.includes(nom)))
    throw new TypeError("Paramètres inattendus.");
  const encodeur = new TextEncoder();
  for (const valeur of Object.values(valeurs)) {
    if (
      typeof valeur !== "string" ||
      !valeur.isWellFormed() ||
      valeur.includes("\0") ||
      encodeur.encode(valeur).length > 4096
    )
      throw new TypeError("Valeur de paramètre invalide.");
  }
  const octets = encodeur.encode(JSON.stringify(valeurs));
  const base64 = btoa(Array.from(octets, (octet) => String.fromCharCode(octet)).join(""));
  const trame = `@VLC1 ${base64}\n`;
  if (trame.length > 16384) throw new TypeError("Paramètres trop volumineux.");
  return trame;
}
