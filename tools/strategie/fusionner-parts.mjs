import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const lignes = new Set();
for (const part of readdirSync("parts")) {
  const fichier = join("parts", part, "historique.jsonl");
  if (existsSync(fichier)) {
    for (const ligne of readFileSync(fichier, "utf8").split("\n")) if (ligne) lignes.add(ligne);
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
