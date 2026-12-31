import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import process from "node:process";

import { pageServie } from "../support/navigation-application-exterieure.mjs";

const resume = process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_STEP_SUMMARY;

export async function armerReleveFuseaux(context, chemin) {
  if (!resume) return () => {};
  const descripteur = JSON.parse(readFileSync(chemin, "utf8"));
  descripteur.boot.cmdline += " VAULT_RELEVE_FUSEAUX=1";
  const adresse = "**/artifacts/application.json";
  const servir = (route) => route.fulfill({ json: descripteur });
  await context.route(adresse, servir);
  // Le POST de l'épreuve doit rester visible dans les événements réseau de Playwright.
  return () => context.unroute(adresse, servir);
}

export async function publierReleveFuseaux(page, application, nom, totalMs) {
  if (!resume) return;
  const compte = application.compte ?? application;
  assert.equal(compte.instantaneUtilise, false, "Le relevé exige un démarrage à froid.");
  const { lancementVersPontMs, pontVersSanteMs } = compte.decomposition;
  const railsMs = lancementVersPontMs + pontVersSanteMs;
  assert.ok(
    Number.isFinite(railsMs) && railsMs > 0,
    "Jalons manquants pour le chargement de Rails.",
  );

  const fuseaux = await pageServie(page)
    .locator("body")
    .evaluate(async () => {
      const reponse = await globalThis.fetch("/vault/releve-fuseaux", {
        signal: globalThis.AbortSignal.timeout(90_000),
      });
      if (!reponse.ok) throw new Error(`La requête des fuseaux a répondu ${reponse.status}.`);
      return reponse.json();
    });
  assert.ok(fuseaux.codePrecharge && fuseaux.eagerLoadUs > 0, "Le code doit être préchargé.");
  assert.equal(fuseaux.precharge, false, "TZInfo figure encore dans le préchargement du guest.");
  assert.equal(fuseaux.appels, 0, "Le préchargement a appelé TZInfo.eager_load!.");
  assert.equal(
    fuseaux.source,
    "TZInfo::DataSources::RubyDataSource",
    "L'application doit lire les données Ruby des fuseaux.",
  );
  assert.equal(fuseaux.donnees, "/app/vendor/vault-tzinfo-data/lib/tzinfo/data.rb");
  assert.deepEqual(fuseaux.valeurs, {
    UTC: ["UTC", "UTC", true, 0, 0],
    Paris: ["Paris", "Paris", true, 3600, 7200],
  });
  assert.ok(fuseaux.nombreZones > 100, "La liste des fuseaux est incomplète.");

  const eagerMs = fuseaux.eagerLoadUs / 1000;
  const rapport = (100 * eagerMs) / railsMs;
  const secondes = (ms) => (ms / 1000).toFixed(3);
  const premier = fuseaux.premierDejaCharge
    ? "Europe/Andorra avait déjà servi avant la requête de contrôle."
    : `Le premier accès à Europe/Andorra a pris ${(fuseaux.premierUs / 1000).toFixed(3)} ms.`;
  const releve = { application: nom, totalMs, railsMs, eagerMs, rapport, ...fuseaux };
  appendFileSync(
    resume,
    `\n### Fuseaux horaires — ${nom}\n\n` +
      `Sur ce démarrage à froid, le préchargement a pris ${secondes(eagerMs)} s, soit ` +
      `${rapport.toFixed(2)} % des ${secondes(railsMs)} s du chargement de Rails. ` +
      `Du clic à la première page, le total est de ${secondes(totalMs)} s.\n\n` +
      `${premier} La liste des fuseaux a pris ${(fuseaux.tousUs / 1000).toFixed(3)} ms.\n\n` +
      `\`\`\`json\n${JSON.stringify(releve)}\n\`\`\`\n`,
  );
  console.log(`[fuseaux] ${JSON.stringify(releve)}`);
}
