import { appendFileSync, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename } from "node:path";
import { execFileSync } from "node:child_process";

// Jamais de corps de requête, de secret, de pile ou de texte d'erreur dans l'historique.
export default class Mesures {
  onBegin() {
    mkdirSync("reports/strategie", { recursive: true });
    this.sha = process.env.GITHUB_SHA || "local";
    if (!process.env.GITHUB_SHA) {
      try {
        if (!execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }))
          this.sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      } catch {
        /* hors Git */
      }
    }
  }
  onTestEnd(test, result) {
    const projet = test.parent.project()?.name ?? "defaut";
    const env = [
      process.env.GITHUB_ACTIONS ? "GitHub" : "local",
      process.platform,
      process.arch,
      process.version,
      availableParallelism() + " CPU",
      projet,
    ].join("/");
    const ok = result.status === test.expectedStatus;
    const cause = ok
      ? ""
      : result.status === "timedOut"
        ? "délai"
        : /timeout|timed out/i.test(result.error?.message ?? "")
          ? "attente"
          : result.status;
    const spec = basename(test.location.file, ".spec.mjs");
    const ligne = {
      id: test.id,
      spec,
      titre:
        projet === "mvp-court"
          ? "Une note et sa pièce, verrouillage immédiat puis relecture à froid"
          : test.title,
      tentative: result.retry,
      environnement: env,
      date: new Date().toISOString(),
      sha: this.sha,
      run: process.env.GITHUB_RUN_ID ?? null,
      ms: result.duration,
      statut: result.status,
      ok,
      cause,
    };
    appendFileSync("reports/strategie/historique.jsonl", JSON.stringify(ligne) + "\n");
    if (!ok && result.status !== "skipped" && process.env.GITHUB_ACTIONS)
      console.log(
        "::error::" +
          spec.replace(/[^a-zA-Z0-9_-]/g, "_") +
          " - " +
          cause +
          " (" +
          result.duration +
          " ms)",
      );
  }
}
