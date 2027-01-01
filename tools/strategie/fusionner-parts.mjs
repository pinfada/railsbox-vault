import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const lignes = new Set();
if (!existsSync("parts")) console.log("Aucun artefact de part à consolider.");
else {
  for (const entree of readdirSync("parts", { recursive: true, withFileTypes: true })) {
    if (!entree.isFile() || entree.name !== "historique.jsonl") continue;
    for (const ligne of readFileSync(join(entree.parentPath, entree.name), "utf8").split("\n"))
      if (ligne) lignes.add(ligne);
  }
}
if (lignes.size) {
  mkdirSync("reports/strategie", { recursive: true });
  writeFileSync(
    "reports/strategie/historique.jsonl",
    [...lignes]
      .sort((a, b) => {
        try {
          return (JSON.parse(a).date || "").localeCompare(JSON.parse(b).date || "");
        } catch {
          return 0;
        }
      })
      .join("\n") + "\n",
  );
  execFileSync(process.execPath, ["tools/strategie/bilan.mjs"], { stdio: "inherit" });
}
