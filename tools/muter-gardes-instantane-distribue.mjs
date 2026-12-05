#!/usr/bin/env node
// Campagne de mutation des gardes de l'instantané DISTRIBUÉ (#349, ADR 0058) : la LIAISON, la
// BARRIÈRE des requêtes et le REPLI au boot à froid.
//
//     node tools/muter-gardes-instantane-distribue.mjs [--json]
//
// Chaque mutant RETIRE ou AFFAIBLIT une garde ; il doit faire rougir au moins une épreuve. Un
// survivant est une garde que rien ne prouve : une mémoire restaurée sous un autre émulateur, une
// requête qui atteint Rails avant le réensemencement, ou un coffre servi à moitié restauré.

import { fileURLToPath } from "node:url";

import { campagneDeMutation } from "./moteur-de-mutation.mjs";

const LIAISON = "src/vm/instantane-distribue/liaison.mjs";
const REPRISE = "src/vm/instantane-distribue/reprise-distribuee.mjs";
const CROCHETS = "src/vm/instantane-distribue/crochets.mjs";
const DELTA = "src/vm/instantane-distribue/delta.mjs";
const CLIENT = "src/vm/serial-http-client.mjs";
const ADAPTATEUR = "src/vm/v86-buffer-adapter.mjs";
const PONT = "tools/build-reference-image/guest/serial-bridge.py";

const EPREUVE_LIAISON = "tests/unit/vm-instantane-distribue-liaison.test.mjs";
const EPREUVE_REPLI = "tests/unit/vm-instantane-distribue-repli.test.mjs";
const EPREUVE_BARRIERE = "tests/unit/vm-instantane-distribue-barriere.test.mjs";
const EPREUVE_DELTA = "tests/unit/vm-instantane-distribue-delta.test.mjs";
const EPREUVE_GUEST = "tests/unit/guest-controle-du-coffre.test.mjs";

export const MUTATIONS = Object.freeze([
  // --- La LIAISON -------------------------------------------------------------------------------
  {
    nom: "une grandeur de liaison qui diffère est admise",
    garde: "confronterLaLiaison — l'égalité de chaque grandeur",
    fichier: LIAISON,
    avant: "    if (attendue === undefined || attendue === null || attendue !== observee) {\n",
    apres: "    if (attendue === undefined || attendue === null) {\n",
    epreuves: [EPREUVE_LIAISON, EPREUVE_REPLI],
  },
  {
    nom: "une grandeur ABSENTE de la liaison déclarée est admise",
    garde: "confronterLaLiaison — rien n'est complété",
    fichier: LIAISON,
    avant: "    if (attendue === undefined || attendue === null || attendue !== observee) {\n",
    apres: "    if (attendue !== undefined && attendue !== observee) {\n",
    epreuves: [EPREUVE_LIAISON],
  },
  {
    nom: "la ligne de commande sort de la liaison",
    garde: "CLES_DE_LIAISON — la cmdline à l'octet",
    fichier: LIAISON,
    avant: '  "memoireOctets",\n  "cmdline",\n]);',
    apres: '  "memoireOctets",\n]);',
    epreuves: [EPREUVE_LIAISON],
  },
  {
    nom: "l'émulateur (wasm) sort de la liaison",
    garde: "CLES_DE_LIAISON — l'empreinte de v86.wasm",
    fichier: LIAISON,
    avant: '  "libv86",\n  "wasm",\n',
    apres: '  "libv86",\n',
    epreuves: [EPREUVE_LIAISON, EPREUVE_REPLI],
  },
  {
    nom: "une compression autre que gzip est admise",
    garde: "formeDuMorceau — gzip obligatoire",
    fichier: LIAISON,
    avant: '  if (morceau.compression !== "gzip") return',
    apres: "  if (false) return",
    epreuves: [EPREUVE_LIAISON, EPREUVE_REPLI],
  },
  // --- Le REPLI : rien n'est écrit avant d'avoir tout vérifié ------------------------------------
  {
    nom: "l'empreinte d'un morceau téléchargé n'est plus confrontée",
    garde: "acquerirUnMorceau — l'empreinte décompressée",
    fichier: REPRISE,
    avant: "  if (obtenue !== morceau.sha256) {\n",
    apres: "  if (false) {\n",
    epreuves: [EPREUVE_REPLI],
  },
  {
    nom: "la liaison n'est plus confrontée avant le téléchargement",
    garde: "verifierAvantDEcrire — forme et liaison",
    fichier: REPRISE,
    avant:
      "  const motif = formeDeLInstantane(instantane) ?? confronterLaLiaison(instantane.liaison, presente);\n",
    apres: "  const motif = null;\n",
    epreuves: [EPREUVE_REPLI],
  },
  {
    nom: "un échec marqué n'est plus rebooté à froid",
    garde: "demarrerAvecRepli — le boot à froid sur `repliAFroid`",
    fichier: REPRISE,
    avant: "    if (erreur?.repliAFroid !== true) throw erreur;\n",
    apres: "    throw erreur;\n",
    epreuves: [EPREUVE_REPLI],
  },
  {
    nom: "toute erreur est absorbée par le repli",
    garde: "demarrerAvecRepli — seules les erreurs marquées",
    fichier: REPRISE,
    avant: "    if (erreur?.repliAFroid !== true) throw erreur;\n",
    apres: "",
    epreuves: [EPREUVE_REPLI],
  },
  {
    nom: "un delta qui échoue à s'appliquer n'est plus marqué pour le repli",
    garde: "preparerLaRepriseDistribuee — l'échec après écriture",
    fichier: REPRISE,
    avant:
      "      repliAFroid: true,\n      cause: erreur,\n    });\n  }\n  adapter.armerLaRepriseDistribuee();",
    apres: "      cause: erreur,\n    });\n  }\n  adapter.armerLaRepriseDistribuee();",
    epreuves: [EPREUVE_REPLI],
  },
  {
    nom: "un delta d'un autre disque est admis",
    garde: "decoderLeDelta — la taille du disque décrit",
    fichier: DELTA,
    avant: "  if (decrit !== disqueOctets) {\n",
    apres: "  if (false) {\n",
    epreuves: [EPREUVE_DELTA, EPREUVE_REPLI],
  },
  // --- La BARRIÈRE --------------------------------------------------------------------------------
  {
    nom: "une requête part pendant la barrière",
    garde: "createSerialHttpClient.request — le refus pendant la barrière",
    fichier: CLIENT,
    avant: "      if (retenu) throw requeteRetenue(methode, chemin);\n",
    apres: "",
    epreuves: [EPREUVE_BARRIERE],
  },
  {
    nom: "la barrière tombe AVANT le dernier crochet",
    garde: "jouerLesCrochets — la barrière ne tombe qu'à la fin",
    fichier: CROCHETS,
    avant: '  const debut = performance.now();\n  await jouer(session, "horloge"',
    apres:
      '  const debut = performance.now();\n  session.libererLesRequetes();\n  await jouer(session, "horloge"',
    epreuves: [EPREUVE_BARRIERE],
  },
  {
    nom: "un secret neuf absent passe pour un succès",
    garde: "jouerLesCrochets — le condensat du secret neuf",
    fichier: CROCHETS,
    avant: '(CONDENSAT.test(String(r?.secret)) ? null : "aucun secret neuf rendu")',
    apres: "null",
    epreuves: [EPREUVE_BARRIERE],
  },
  {
    nom: "un contrôle refusé par le guest passe pour un succès",
    garde: "createSerialHttpClient.controle — le statut 200 exigé",
    fichier: CLIENT,
    avant: "      if (reponse.statut !== 200) {\n",
    apres: "      if (false) {\n",
    epreuves: [EPREUVE_BARRIERE],
  },
  {
    nom: "une mémoire distribuée est restaurée sans delta appliqué",
    garde: "confronterLaMarqueDistribuee — l'adaptateur armé",
    fichier: ADAPTATEUR,
    avant: "  if (!arme) {\n",
    apres: "  if (false) {\n",
    epreuves: [EPREUVE_BARRIERE],
  },
  {
    nom: "le pont laisse passer une requête retenue",
    garde: "finish_request — le refus d'une requête retenue",
    fichier: PONT,
    avant: '    if entree.get("retenue"):\n',
    apres: "    if False:\n",
    epreuves: [EPREUVE_GUEST],
  },
]);

function rapporter({ resultats }, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify({ resultats }, null, 2)}\n`);
    return resultats;
  }
  for (const resultat of resultats) {
    const verdict = resultat.tue ? "TUÉ" : resultat.applicable ? "SURVIVANT" : "NON APPLICABLE";
    process.stdout.write(`[${verdict}] ${resultat.nom}\n        garde : ${resultat.garde}\n`);
    if (resultat.raison) process.stdout.write(`        ${resultat.raison}\n`);
  }
  const tues = resultats.filter(({ tue }) => tue).length;
  process.stdout.write(`\n${tues}/${resultats.length} mutants tués.\n`);
  return resultats;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const resultats = rapporter(
    campagneDeMutation({ mutations: MUTATIONS, etiquette: "instantane-distribue" }),
    process.argv.includes("--json"),
  );
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
