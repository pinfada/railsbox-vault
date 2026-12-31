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

function lireReleve(page, requete = "") {
  return pageServie(page)
    .locator("body")
    .evaluate(async (_corps, suffixe) => {
      const reponse = await globalThis.fetch("/vault/releve-fuseaux" + suffixe, {
        signal: globalThis.AbortSignal.timeout(90_000),
      });
      if (!reponse.ok) throw new Error(`La requête du relevé a répondu ${reponse.status}.`);
      return reponse.json();
    }, requete);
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

  const fuseaux = await lireReleve(page);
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
  publierLancementRuby(nom, railsMs, fuseaux.lancement);
}

function publierLancementRuby(application, railsMs, jalons) {
  assert.ok(jalons, "Le relevé du lancement de Ruby est absent.");
  const { lancementUs, entreeUs, execUs, rubyUs, pontPretUs, ticsPont, deltaCpu, deltaDisque } =
    jalons;
  assert.ok(
    lancementUs > 0 &&
      lancementUs <= entreeUs &&
      entreeUs <= execUs &&
      execUs <= rubyUs &&
      pontPretUs >= lancementUs,
    "Les jalons du lancement de Ruby sont incomplets ou incohérents.",
  );

  const avantRubyMs = (rubyUs - lancementUs) / 1000;
  const avantExecMs = (execUs - lancementUs) / 1000;
  const apresExecMs = avantRubyMs - avantExecMs;
  // Linux i386 expose ces compteurs /proc en unités USER_HZ (100 par seconde).
  const pontCpuMs = ticsPont === null ? null : 10 * (ticsPont[0] + ticsPont[1]);
  const noyauMs = 10 * (deltaCpu[2] + deltaCpu[5] + deltaCpu[6]);
  const [lectures, , secteurs, lectureMs] = deltaDisque;
  const part = (ms, total) => `${((100 * ms) / total).toFixed(1)} %`;
  const pont =
    pontCpuMs === null
      ? "Le processus du pont n'a pas été identifié au point Ruby."
      : `Le pont a cumulé ${pontCpuMs} ms CPU, soit ${part(pontCpuMs, avantRubyMs)} de l'intervalle.`;
  const releve = {
    application,
    railsMs,
    avantRubyMs,
    avantExecMs,
    apresExecMs,
    pontCpuMs,
    noyauMs,
    ...jalons,
  };
  appendFileSync(
    resume,
    `\n### Avant le premier code Ruby — ${application}\n\n` +
      `Le premier code Ruby arrive après ${avantRubyMs.toFixed(1)} ms (${part(avantRubyMs, railsMs)} du chargement de Rails). ` +
      `Sur cet intervalle, ${avantExecMs} ms précèdent l'exec et ${apresExecMs.toFixed(1)} ms le suivent.\n\n` +
      `${pont} Le noyau a compté ${noyauMs} ms CPU (système, interruptions matérielles et logicielles). ` +
      `Le disque système ${jalons.disque} a compté ${lectures} lectures, ${secteurs} secteurs de 512 octets et ${lectureMs} ms cumulées de lecture. ` +
      `Ces compteurs se recouvrent. ${apresExecMs.toFixed(1)} ms restent sans attribution exclusive après l'exec.\n\n` +
      `\`\`\`json\n${JSON.stringify(releve)}\n\`\`\`\n`,
  );
  console.log(`[avant-ruby] ${JSON.stringify(releve)}`);
}

export async function publierGemmesParDefaut(page) {
  if (!resume) return;
  const essais = await lireReleve(page, "?gemmes-par-defaut");
  assert.deepEqual(
    essais.map(({ gemmesParDefaut }) => gemmesParDefaut),
    [true, false, false, true],
  );
  assert.ok(
    essais.every(({ succes, dureeUs }) => succes && dureeUs > 0),
    "Un essai Ruby a échoué.",
  );
  const ecartsUs = [essais[0].dureeUs - essais[1].dureeUs, essais[3].dureeUs - essais[2].dureeUs];
  appendFileSync(
    resume,
    `\n### Gemmes par défaut — MVP court, après la santé\n\n` +
      `Les deux paires de commandes dans ce guest donnent des écarts de ${ecartsUs.map((us) => (us / 1000).toFixed(1)).join(" et ")} ms.\n\n` +
      `\`\`\`json\n${JSON.stringify(essais)}\n\`\`\`\n`,
  );
  console.log(`[gemmes-par-defaut] ${JSON.stringify({ essais, ecartsUs })}`);
}
