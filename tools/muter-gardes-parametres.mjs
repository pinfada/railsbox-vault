#!/usr/bin/env node
// Éprouve les gardes du canal privé, de la déclaration et du registre de l'ADR 0060.
import { fileURLToPath } from "node:url";
import reserves from "../src/vm/noms-reserves-parametres.mjs";
import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const CANAL_GUEST = "tools/build-reference-image/guest/canal-parametres.py";
const STOCKAGE = "tools/build-reference-image/guest/stockage-parametres.py";
const CANAL_HOTE = "src/vm/canal-parametres.mjs";
const PLAN = "src/vm/parametres-applicatifs.mjs";
const RESERVES = "src/vm/noms-reserves-parametres.json";

const E_GUEST = "tests/unit/stockage-parametres-guest.test.mjs";
const E_HOTE = "tests/unit/parametres-applicatifs-plan.test.mjs";
const E_CANAL = "tests/unit/canal-parametres.test.mjs";
const E_INTEROP = "tests/unit/canal-parametres-interop.test.mjs";

const COMPLETER =
  "        valeurs = valeurs_actives(declarations, stockage.completer(dossier, ajouts))\n";
const ACQUITTER = '        sortie.write(b"@VLP2 OK\\n")\n        sortie.flush()\n';

function mutation(fichier, epreuves, nom, avant, apres) {
  return {
    fichier,
    epreuves,
    nom,
    garde: `${fichier} — ${avant.trim().split("\n")[0]}`,
    avant,
    apres,
  };
}

const NOMS_EPROUVES = [...reserves.noms, ...reserves.prefixes, ...reserves.suffixes];

export const MUTATIONS = Object.freeze([
  mutation(
    CANAL_GUEST,
    [E_GUEST],
    "OK est émis avant completer",
    COMPLETER + ACQUITTER,
    ACQUITTER + COMPLETER,
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le tampon du fichier n'est plus vidé avant fsync",
    "            fichier.flush()\n",
    "",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le fichier n'est plus synchronisé",
    "            os.fsync(fichier.fileno())\n",
    "",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le répertoire n'est plus synchronisé",
    "            os.fsync(repertoire)\n",
    "            pass\n",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le registre est créé en 0644",
    "0), 0o600)\n        with os.fdopen",
    "0), 0o644)\n        with os.fdopen",
  ),
  // « ! » ne peut correspondre à aucun nom valide. L'entrée cesse de réserver son nom ou motif.
  ...NOMS_EPROUVES.map((nom) =>
    mutation(RESERVES, [E_INTEROP], `la réserve ${nom} disparaît`, JSON.stringify(nom), '"!"'),
  ),
  mutation(
    PLAN,
    [E_INTEROP],
    "l'hôte ignore les noms exacts réservés",
    "    !INTERDITS.has(nom) &&",
    "    true &&",
  ),
  mutation(
    STOCKAGE,
    [E_INTEROP],
    "le guest ignore les noms exacts réservés",
    "            or nom in INTERDITS\n",
    "",
  ),
  mutation(
    CANAL_GUEST,
    [E_INTEROP],
    "le guest recompte les caractères du libellé",
    '            champs.discard("libelle")\n',
    '            champs.discard("libelle")\n            if len(entree.get("libelle", "").strip()) < 3:\n                raise ValueError("déclaration invalide")\n',
  ),
  mutation(
    PLAN,
    [E_HOTE],
    "l'hôte admet une valeur de 4 097 octets",
    ".length <= 4096",
    ".length <= 4097",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le guest admet une valeur de 4 097 octets",
    'len(valeur.encode("utf-8")) > 4096',
    'len(valeur.encode("utf-8")) > 4097',
  ),
  mutation(
    PLAN,
    [E_HOTE],
    "le plan hôte admet 129 entrées",
    "Object.keys(existants).length > 128",
    "Object.keys(existants).length > 129",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le registre guest admet 129 entrées",
    "len(valeurs) > 128",
    "len(valeurs) > 129",
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le registre dépasse 256 Kio en lecture",
    '    if len(brut) > MAX_OCTETS:\n        raise ValueError("stockage invalide")\n    try:',
    '    if len(brut) > MAX_OCTETS + 1:\n        raise ValueError("stockage invalide")\n    try:',
  ),
  mutation(
    STOCKAGE,
    [E_GUEST],
    "le registre dépasse 256 Kio en écriture",
    '    if len(brut) > MAX_OCTETS:\n        raise ValueError("stockage invalide")\n    cible =',
    '    if len(brut) > MAX_OCTETS + 1:\n        raise ValueError("stockage invalide")\n    cible =',
  ),
  mutation(
    CANAL_HOTE,
    [E_CANAL],
    "l'hôte envoie une trame canonique de 16 387 octets",
    "trame.length > MAX_LIGNE",
    "trame.length > MAX_LIGNE + 3",
  ),
  mutation(
    CANAL_HOTE,
    [E_CANAL],
    "l'hôte accepte une ligne de 16 385 octets",
    "c.octetsLigne > MAX_LIGNE",
    "c.octetsLigne > MAX_LIGNE + 1",
  ),
  mutation(
    CANAL_HOTE,
    [E_CANAL],
    "l'hôte mesure la ligne en unités UTF-16",
    "c.octetsLigne += octetsDuCaractere(caractere, c.ligne);",
    "c.octetsLigne += caractere.length;",
  ),
  mutation(
    CANAL_GUEST,
    [E_GUEST],
    "le guest décode une ligne de 16 385 octets",
    "len(ligne) > MAX_LIGNE",
    "len(ligne) > MAX_LIGNE + 1",
  ),
  mutation(
    CANAL_GUEST,
    [E_GUEST],
    "le guest lit la trame sans borne",
    "entree.readline(MAX_LIGNE + 1)",
    "entree.readline()",
  ),
]);

function rapporter({ resultats }, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ resultats }, null, 2)}\n`);
  } else {
    for (const { nom, tue, applicable, raison } of resultats) {
      const verdict = tue ? "TUÉ" : applicable ? "SURVIVANT" : "NON APPLICABLE";
      process.stdout.write(`[${verdict}] ${nom}\n`);
      if (raison) process.stdout.write(`        ${raison}\n`);
    }
    const tues = resultats.filter(({ tue }) => tue).length;
    process.stdout.write(`\n${tues}/${resultats.length} mutants tués.\n`);
  }
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rapporter(
    campagneDeMutation({ mutations: MUTATIONS, etiquette: "parametres" }),
    process.argv.includes("--json"),
  );
}
