import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const incidents = JSON.parse(readFileSync(new URL("./incidents.json", import.meta.url), "utf8"));
const dossier = "reports/strategie";
const fichier = dossier + "/historique.jsonl";
export function lire() {
  if (!existsSync(fichier)) return [];
  return decouvrirMesures(readFileSync(fichier, "utf8"));
}
export function decouvrirMesures(texte) {
  const lignes = [];
  for (const ligne of texte.split("\n")) {
    if (!ligne.trim()) continue;
    try {
      const mesure = JSON.parse(ligne);
      if (
        typeof mesure?.id === "string" &&
        typeof mesure.environnement === "string" &&
        typeof mesure.ok === "boolean" &&
        Number.isFinite(mesure.ms)
      ) {
        lignes.push(mesure);
        continue;
      }
    } catch {
      // Un arrêt pendant l'écriture peut laisser la dernière ligne incomplète.
    }
    console.warn("Mesure historique illisible ignorée");
  }
  return lignes;
}
export function echecsRecents(lignes = lire()) {
  const derniers = new Map();
  for (const l of lignes)
    if (l.statut !== "skipped") derniers.set(JSON.stringify([l.id, l.environnement]), l);
  return [...new Set([...derniers.values()].filter((l) => !l.ok).map((l) => l.spec))];
}
export function synthese(lignes) {
  const groupes = new Map();
  for (const l of lignes) {
    if (l.statut === "skipped") continue;
    const cle = JSON.stringify([l.id, l.environnement]);
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(l);
  }
  return [...groupes.values()]
    .map((g) => {
      const temps = g.map((l) => l.ms).sort((a, b) => a - b);
      const percentile = (p) => temps[Math.ceil(temps.length * p) - 1];
      const echecs = g.filter((l) => !l.ok);
      const dernier = g.at(-1);
      return {
        ...dernier,
        incident:
          incidents.find((i) => i.spec === dernier.spec && dernier.titre?.includes(i.contient)) ??
          null,
        n: g.length,
        echecs: echecs.length,
        mediane: percentile(0.5),
        p95: percentile(0.95),
        intermittent: echecs.some((l) =>
          g.some((v) => v.ok && v.sha === l.sha && v.sha !== "local"),
        ),
        dernierEchec: echecs.at(-1)?.date ?? null,
        cause: echecs.at(-1)?.cause ?? "",
      };
    })
    .sort((a, b) => Number(a.ok) - Number(b.ok) || b.echecs - a.echecs || b.p95 - a.p95);
}
const cellule = (s) =>
  String(s)
    .replace(/[|<>\r\n]/g, " ")
    .replaceAll("\u0060", "'");
export function produire() {
  mkdirSync(dossier, { recursive: true });
  const lignes = lire();

  // Conserver les 30 derniers résultats de chaque scénario et environnement.
  const comptes = new Map();
  const recentes = lignes
    .reverse()
    .filter((l) => {
      const k = JSON.stringify([l.id, l.environnement]);
      comptes.set(k, (comptes.get(k) ?? 0) + 1);
      return comptes.get(k) <= 30;
    })
    .reverse();
  const stats = synthese(recentes);
  writeFileSync(fichier, recentes.map((l) => JSON.stringify(l) + "\n").join(""));
  const entete = [
    "## Fiabilité des tests",
    "",
    "Durées en ms. Les résultats ignorés sont exclus. Un intermittent a réussi et échoué sur la même révision et le même environnement.",
    "",
    "| Scénario | Environnement | Dernier | Réussite | Échecs | Médiane | p95 | Intermittent | Dernier échec | Symptôme | Suivi du scénario |",
    "|---|---|---|---:|---:|---:|---:|---|---|---|---|",
  ];
  const rows = stats.map(
    (l) =>
      "| " +
      [
        l.spec + " · " + l.titre,
        l.environnement,
        l.statut,
        (((l.n - l.echecs) * 100) / l.n).toFixed(1) + " %",
        l.echecs + "/" + l.n,
        l.mediane,
        l.p95,
        l.intermittent ? "oui" : "",
        l.dernierEchec ?? "",
        l.cause,
        l.incident ? `#${l.incident.ticket} · ${l.incident.cause} · ${l.incident.correction}` : "",
      ]
        .map(cellule)
        .join(" | ") +
      " |",
  );
  const md = (n) => [...entete, ...rows.slice(0, n), ""].join("\n");
  writeFileSync(dossier + "/bilan.md", md(rows.length));
  const html = readFileSync(new URL("./tableau.html", import.meta.url), "utf8");
  writeFileSync(
    dossier + "/bilan.html",
    html.replace("__VAULT_BILAN__", () => JSON.stringify(stats).replaceAll("<", "\\u003c")),
  );
  writeFileSync(dossier + "/bilan.json", JSON.stringify(stats, null, 2) + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md(20));
  console.log(md(10));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) produire();
