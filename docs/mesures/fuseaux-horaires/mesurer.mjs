import assert from "node:assert/strict";
import console from "node:console";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import process from "node:process";
import { ouvrirBanc } from "../../../tools/mesurer-premier-demarrage.mjs";

const applications = ["vierge", "reference", "home-hq"];
const versions = ["temoin", "volet1", "complet"];

function tourner(liste, tour) {
  return [...liste.slice(tour), ...liste.slice(0, tour)];
}

function plan(mode) {
  if (mode === "fuseaux-rouge") return [{ tour: 0, application: "reference", version: "temoin" }];
  if (mode === "fuseaux-pilote")
    return [
      ...versions.map((version) => ({ tour: 0, application: "vierge", version })),
      { tour: 0, application: "vierge", version: "complet", sansCache: true },
    ];
  return [0, 1, 2].flatMap((tour) =>
    tourner(applications, tour).flatMap((application) => {
      const controles = application === "vierge" ? tourner(["volet1", "complet"], tour % 2) : [];
      return [
        ...tourner(versions, tour).map((version) => ({ tour: tour + 1, application, version })),
        ...controles.map((version) => ({ tour: tour + 1, application, version, sansCache: true })),
      ];
    }),
  );
}

function servirPaquet({ application, version, sansCache }, actif) {
  const dossier = `artifacts/fuseaux/fuseaux-${version}-${application}`;
  const descripteur = JSON.parse(readFileSync(`${dossier}/application.json`, "utf8"));
  if (sansCache) descripteur.boot.cmdline += " mesure_fuseaux_sans_cache=1";
  if (actif !== dossier) {
    if (actif) renameSync("artifacts/reference-image", `${actif}/reference-image`);
    renameSync(`${dossier}/reference-image`, "artifacts/reference-image");
  }
  writeFileSync("artifacts/application.json", JSON.stringify(descripteur));
  return dossier;
}

function observer(page) {
  return async () => {
    const cadre = page.frameLocator("#document-applicatif").frameLocator("#application-servie");
    return {
      fuseaux: await cadre.locator("body").evaluate(async () => {
        const reponse = await globalThis.fetch("/vault/mesure-fuseaux-542", {
          signal: globalThis.AbortSignal.timeout(90_000),
        });
        if (!reponse.ok) throw new Error(`La requête de mesure a répondu ${reponse.status}.`);
        return reponse.json();
      }),
    };
  };
}

function verifier(essai, mode) {
  assert.equal(essai.instantaneUtilise, false, "Le démarrage à froid doit être confirmé.");
  assert.ok(essai.totalMs > 0 && essai.etapes.chargementDeRailsMs > 0, "Durée navigateur absente.");
  const { fuseaux } = essai;
  assert.ok(
    fuseaux.eagerLoad && fuseaux.eagerLoadUs > 0,
    "L'initialiseur doit précharger le code.",
  );
  if (essai.version === "temoin" && mode !== "fuseaux-rouge") {
    assert.equal(fuseaux.tzinfoPrecharge, true, "Le témoin doit garder TZInfo.");
    assert.equal(fuseaux.appels, 1, "Le témoin doit appeler TZInfo.eager_load!.");
  } else {
    assert.equal(
      fuseaux.tzinfoPrecharge,
      false,
      "TZInfo figure encore dans le préchargement du guest.",
    );
    assert.equal(fuseaux.appels, 0, "Rails a préchargé les fuseaux horaires.");
  }
  assert.equal(fuseaux.cacheDesactive, Boolean(essai.sansCache));
  if (essai.version === "complet") {
    assert.equal(fuseaux.source, "TZInfo::DataSources::RubyDataSource");
    assert.equal(fuseaux.donneesSurChemin, true, "Bundler a retiré les données du coffre.");
    const chemin = fuseaux.gemmeApplication
      ? `${fuseaux.gemmeApplication}/lib/tzinfo/data.rb`
      : "/app/vendor/vault-tzinfo-data/lib/tzinfo/data.rb";
    assert.equal(fuseaux.donnees, chemin);
    if (!essai.sansCache) {
      assert.match(essai.fabrication.cache ?? "", /\d+ définitions, \d+ entrées vérifiées/);
    }
    if (!essai.sansCache && !fuseaux.premierDejaCharge) {
      assert.equal(
        fuseaux.definitionDansCache,
        true,
        "Le guest ne relit pas la définition dans le cache.",
      );
    }
  }
  assert.deepEqual(fuseaux.valeurs, {
    UTC: ["UTC", "UTC", true, true, 0, 0],
    Paris: ["Paris", "Paris", true, true, 3600, 7200],
  });
  assert.ok(fuseaux.liste.length > 100, "La liste des fuseaux est incomplète.");
}

function comparer(essai, temoin) {
  if (!temoin || essai === temoin || essai.echec) return;
  assert.deepEqual(
    essai.fuseaux.verrous,
    temoin.fuseaux.verrous,
    "Le Gemfile ou le verrou diffère.",
  );
  assert.deepEqual(essai.fuseaux.liste, temoin.fuseaux.liste, "La liste des fuseaux diffère.");
  assert.deepEqual(
    essai.fuseaux.valeurs,
    temoin.fuseaux.valeurs,
    "Les résultats des fuseaux diffèrent.",
  );
}

async function mesurer(mode) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(existsSync("artifacts/reference-image"), false);
  const rapport = {
    execution: process.env.GITHUB_RUN_ID,
    revision: process.env.GITHUB_SHA,
    mode,
    machine: { processeur: cpus()[0].model, coeurs: cpus().length, memoireOctets: totalmem() },
    essais: [],
  };
  mkdirSync("reports/mesures", { recursive: true });
  const ecrire = () =>
    writeFileSync("reports/mesures/fuseaux-horaires.json", JSON.stringify(rapport, null, 2) + "\n");
  const banc = await ouvrirBanc();
  let actif;
  try {
    rapport.navigateur = await banc.preparer();
    for (const contexte of plan(mode)) {
      const essai = { ...contexte };
      try {
        actif = servirPaquet(contexte, actif);
        essai.fabrication = JSON.parse(readFileSync(`${actif}/fabrication.json`, "utf8"));
        Object.assign(essai, await banc.essayer(observer));
        verifier(essai, mode);
        const voisins = rapport.essais.filter((autre) => autre.application === essai.application);
        if (essai.version === "temoin") {
          for (const autre of voisins) comparer(autre, essai);
        } else {
          comparer(
            essai,
            voisins.find((autre) => autre.version === "temoin" && !autre.echec),
          );
        }
      } catch (erreur) {
        essai.echec = erreur.message;
        console.error(essai.echec);
        process.exitCode = 1;
      } finally {
        rapport.essais.push(essai);
        ecrire();
        console.log(
          JSON.stringify({
            ...contexte,
            totalMs: essai.totalMs,
            railsMs: essai.etapes?.chargementDeRailsMs,
            eagerLoadUs: essai.fuseaux?.eagerLoadUs,
            source: essai.fuseaux?.source,
            echec: essai.echec,
          }),
        );
      }
    }
  } finally {
    banc.fermer();
  }
}

await mesurer(process.argv[2]);
