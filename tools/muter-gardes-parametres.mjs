#!/usr/bin/env node
// Éprouve les gardes du canal privé, de la déclaration et du registre de l'ADR 0060.
import { fileURLToPath } from "node:url";
import reserves from "../src/vm/noms-reserves-parametres.mjs";
import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const CANAL_GUEST = "tools/build-reference-image/guest/canal-parametres.py";
const STOCKAGE = "tools/build-reference-image/guest/stockage-parametres.py";
const PONT = "tools/build-reference-image/guest/serial-bridge.py";
const CONTROLE = "tools/build-reference-image/guest/controle_du_coffre.py";
const CROCHETS = "src/vm/instantane-distribue/crochets.mjs";
const SESSION = "src/vm/reference-guest-session.mjs";
const BOOT = "src/vm/boot-de-reference.mjs";
const CANAL_HOTE = "src/vm/canal-parametres.mjs";
const PLAN = "src/vm/parametres-applicatifs.mjs";
const RESERVES = "src/vm/noms-reserves-parametres.json";

const E_GUEST = "tests/unit/stockage-parametres-guest.test.mjs";
const E_HOTE = "tests/unit/parametres-applicatifs-plan.test.mjs";
const E_CANAL = "tests/unit/canal-parametres.test.mjs";
const E_INTEROP = "tests/unit/canal-parametres-interop.test.mjs";

const E_CONTROLE = "tests/unit/guest-controle-du-coffre.test.mjs";
const E_BARRIERE = "tests/unit/vm-instantane-distribue-barriere.test.mjs";
const E_SESSION = "tests/unit/reference-guest-session.test.mjs";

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
    PONT,
    [E_GUEST],
    "OK est émis avant la fusion durable",
    '            valeurs = parametres.recevoir("/app/var", entree, sortie, stockage)\n',
    '            parametres.emettre(sortie, b"OK")\n            valeurs = parametres.recevoir("/app/var", entree, sortie, stockage)\n',
  ),
  mutation(
    PONT,
    [E_GUEST],
    "le pont omet stty raw -echo",
    '"raw", "-echo", "-echonl", "-iexten", "cs8", "-parenb"',
    '"icanon", "echo"',
  ),
  mutation(
    CANAL_GUEST,
    [E_GUEST],
    "le terminal brut sans écho cesse d’être exigé avant PRET",
    "    verifier_terminal(entree)\n",
    "",
  ),
  mutation(
    CONTROLE,
    [E_CONTROLE],
    "le guest accepte l'échange avant réensemencement",
    "(_retenues and _reensemence)",
    "_retenues",
  ),
  mutation(
    CONTROLE,
    [E_CONTROLE],
    "le guest accepte l'échange après levée de la barrière",
    "(_retenues and _reensemence)",
    "_reensemence",
  ),
  mutation(
    CONTROLE,
    [E_CONTROLE],
    "la capture publique admet un registre préexistant",
    " or os.path.lexists(FICHIER_PARAMETRES)",
    "",
  ),
  mutation(
    CROCHETS,
    [E_BARRIERE],
    "le Worker injecte avant le réensemencement",
    "  const secret = await jouer(",
    "  await apresReensemencement();\n  const secret = await jouer(",
  ),
  mutation(
    CROCHETS,
    [E_BARRIERE],
    "le Worker libère la barrière guest avant l'échange",
    '  await apresReensemencement();\n  await jouer(session, "liberer", {}, (r) =>\n    r?.retenues === false ? null : "la barrière du guest tient",\n  );\n',
    '  await jouer(session, "liberer", {}, (r) =>\n    r?.retenues === false ? null : "la barrière du guest tient",\n  );\n  await apresReensemencement();\n',
  ),
  mutation(
    SESSION,
    [E_SESSION],
    "le Worker accepte un autre disque IDE pour les paramètres",
    "ideController.primary?.slave?.buffer !== appAdapter",
    "false",
  ),
  mutation(
    BOOT,
    [E_SESSION],
    "le Worker admet un disque non chiffré",
    "guest.parametres !== null &&",
    "false &&",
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
    "une saisie abandonnée part quand même",
    '    if (canal.etat !== "saisie") return;\n',
    "",
  ),
  mutation(
    CANAL_HOTE,
    [E_CANAL],
    "un succès peut être annoncé avant FIN",
    'canal.etat === "validation" && commande === "OK"',
    '["validation", "ajouts"].includes(canal.etat) && commande === "OK"',
  ),
  mutation(
    CANAL_GUEST,
    [E_GUEST],
    "le guest décode une trame logique au-delà de 16 Kio",
    "len(encodage) > MAX_LIGNE",
    "len(encodage) > MAX_LIGNE + 4",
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
