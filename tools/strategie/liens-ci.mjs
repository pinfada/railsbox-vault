import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { parsers } from "prettier/plugins/markdown";

function* destinations(noeud) {
  if (["link", "image", "definition"].includes(noeud.type)) yield noeud.url;
  for (const enfant of noeud.children ?? []) yield* destinations(enfant);
}

const plan = JSON.parse(readFileSync("reports/strategie/plan.json", "utf8"));
if (plan.texteSeul !== true || !plan.fichiers.length) {
  throw new Error("Le plan doit autoriser la voie texte seule.");
}
for (const fichier of plan.fichiers) {
  const arbre = await parsers.markdown.parse(readFileSync(fichier, "utf8"), {});
  for (const destination of destinations(arbre)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(destination)) continue;
    const chemin = decodeURIComponent(destination.split(/[?#]/u, 1)[0]);
    if (!chemin) continue;
    const cible = chemin.startsWith("/")
      ? resolve("." + chemin)
      : resolve(dirname(fichier), chemin);
    if (!existsSync(cible)) {
      console.error(`${fichier} : destination locale introuvable : ${destination}`);
      process.exitCode = 1;
    }
  }
}
