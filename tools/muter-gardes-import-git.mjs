#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { campagneDeMutation } from "./moteur-de-mutation.mjs";

export const MUTATIONS = Object.freeze([
  {
    nom: "le protocole local est accepte",
    garde: "adresseDuDepot - HTTPS ou SSH uniquement",
    fichier: "tools/paquet/source-git.mjs",
    avant: "![" + '"https:", "ssh:"].includes(url.protocol)',
    apres: "false",
    epreuves: ["tests/unit/source-git.test.mjs"],
  },
  {
    nom: "un lien symbolique suivi par Git est accepte",
    garde: "clonerLeDepot - mode 120000 refuse",
    fichier: "tools/paquet/source-git.mjs",
    avant: "if (liensRetenus.length > 0) {",
    apres: "if (false) {",
    epreuves: ["tests/unit/source-git.test.mjs"],
  },
]);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { resultats } = campagneDeMutation({ mutations: MUTATIONS, etiquette: "import-git" });
  if (process.argv.includes("--json"))
    process.stdout.write(`${JSON.stringify({ resultats }, null, 2)}\n`);
  else
    for (const resultat of resultats)
      process.stdout.write(`[${resultat.tue ? "TUE" : "SURVIVANT"}] ${resultat.nom}\n`);
  process.exitCode = resultats.every(({ tue }) => tue) ? 0 : 1;
}
