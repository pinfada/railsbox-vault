import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { planifier, qualification, ordonner } from "./plan.mjs";
import { echecsRecents } from "./bilan.mjs";
import { repartir } from "./parts.mjs";

const [niveau = "plan", ...options] = process.argv.slice(2);
if (!["plan", "t0", "t1", "t2"].includes(niveau))
  throw Error("Niveau attendu : plan, t0, t1 ou t2");
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const base =
  options.find((o) => o.startsWith("--base="))?.slice(7) || process.env.VAULT_BASE || "origin/main";
const fichiers = options
  .filter((o) => !o.startsWith("--"))
  .map((f) => f.replaceAll("\\", "/").replace(/^\.\//, ""));
if (options.some((o) => o.startsWith("--") && !o.startsWith("--base=")))
  throw Error("Option inconnue, utiliser --base=<révision>");
if (!fichiers.length) {
  // Le diff de l'arbre de travail inclut l'index. Conserver les deux côtés des renommages.
  const depart = git(
    "merge-base",
    "HEAD",
    git("rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim(),
  ).trim();
  for (const sortie of [
    git("diff", "--name-only", "--no-renames", "-z", depart, "--"),
    git("ls-files", "--others", "--exclude-standard", "-z"),
  ]) {
    fichiers.push(...sortie.split("\0").filter(Boolean));
  }
}
const plan = planifier(
  fichiers,
  fichiers.filter((f) => !lstatSync(f, { throwIfNoEntry: false })?.isFile()),
);
const action = process.env.VAULT_ACTION;
const complet = qualification(plan, {
  action,
  recette: process.env.VAULT_RECETTE === "true",
  draft: process.env.VAULT_BROUILLON === "true",
});
const texteSeul =
  plan.texteSeul &&
  !complet &&
  ["opened", "reopened", "synchronize", "ready_for_review"].includes(action);
const cible =
  plan.navigateur.some((n) => existsSync("tests/browser/" + n + ".spec.mjs")) || plan.apparence;
const selection = plan.navigateur.filter((n) => existsSync("tests/browser/" + n + ".spec.mjs"));
const parts = repartir(selection);
mkdirSync("reports/strategie", { recursive: true });
writeFileSync(
  "reports/strategie/plan.json",
  JSON.stringify({ ...plan, texteSeul, complet }, null, 2) + "\n",
);
const resume =
  [
    "### Sélection des tests",
    "T0 · " + plan.unitaires.join(", "),
    "Navigateur · " + (plan.navigateur.join(", ") || "aucun"),
    ...(plan.court ? ["Parcours court · npm run test:court"] : []),
    "Apparence · " +
      plan.apparence +
      " · MVP court · " +
      plan.court +
      " · Qualification complète · " +
      complet,
    "CI texte seul · " + texteSeul,
    "Fichiers sans règle · " + plan.inconnus.length,
  ].join("\n\n") + "\n";
console.log(resume);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resume);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `court=${plan.court}\ncomplet=${complet}\ncible=${cible}\ntexte_seul=${texteSeul}\nparts=${JSON.stringify(parts.map((_, i) => i + 1))}\n`,
  );
function lancer(args) {
  const resultat = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (resultat.error) throw resultat.error;
  if (resultat.status !== 0) process.exit(resultat.status ?? 1);
}
if (niveau === "t0" || niveau === "t1") {
  const tests = plan.unitaires
    .map((n) => "tests/unit/" + n + ".test.mjs")
    .filter((f) => existsSync(f));
  if (!tests.length) throw Error("Aucun test unitaire disponible");
  lancer(["--test", ...tests]);
}
if (niveau === "t1" || niveau === "t2") {
  const pw = [
    "node_modules/@playwright/test/cli.js",
    "test",
    "--max-failures=1",
    "--workers=1",
    "--output=reports/traces-cible",
    ...(niveau === "t1" ? ["--project=*chromium*"] : []),
  ];
  const rouges = echecsRecents();
  const part = Number(process.env.VAULT_PART || 1);
  if (!Number.isInteger(part) || part < 1 || part > parts.length) throw Error("Part invalide");
  const specs = ordonner(
    niveau === "t2" && process.env.VAULT_PART ? parts[part - 1] : selection,
    rouges,
  );
  const groupes = new Map();
  for (const n of specs) {
    const config = n.startsWith("coquille-course-")
      ? "playwright.course-onglets.config.mjs"
      : "playwright.config.mjs";
    const cle = (rouges.includes(n) ? "prioritaire" : "suite") + ":" + config;
    if (!groupes.has(cle)) groupes.set(cle, { config, tests: [] });
    groupes.get(cle).tests.push(n);
  }
  for (const { config, tests } of groupes.values()) {
    lancer([...pw, "-c", config, ...tests.map((n) => n + "\\.spec\\.mjs$")]);
  }
  if (plan.apparence && (niveau !== "t2" || part === 1)) {
    // L'auto-épreuve des outils axe simule notamment un écran bloqué pendant une minute.
    // La réserver à un changement de ces outils. La suite intégrale reste dans check:parcours.
    const modifies = plan.fichiers.filter(
      (f) => /^tests\/apparence\/[a-z0-9-]+\.spec\.mjs$/.test(f) && existsSync(f),
    );
    const apparence = [...pw, "-c", "playwright.apparence.config.mjs"];
    if (modifies.length) lancer([...apparence, ...modifies]);
    else if (niveau === "t1")
      lancer([...apparence, "-g", "limites-de-l-entree.spec|light : étape 4 prête"]);
    else lancer([...apparence, "limites-de-l-entree.spec", "parcours-etapes.spec"]);
  }
  if (!selection.length && plan.navigateur.length && !plan.inconnu)
    throw Error("Fichiers ciblés absents");
}
