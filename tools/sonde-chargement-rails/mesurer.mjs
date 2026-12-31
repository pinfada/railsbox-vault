import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { setTimeout as attendre } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

import { ouvrirBanc } from "../mesurer-premier-demarrage.mjs";
import { attribuer, lireTrace, socleObserve, statistiques, verdictSeuil } from "./attribuer.mjs";

const APPLICATIONS = ["vierge", "reference", "home-hq"];
const PROTOCOLE = "f248848";
const PREFIXE = "[mesure-rails] ";

export function ordreDesEssais() {
  return Array.from({ length: 6 }, (_, rang) =>
    APPLICATIONS.map((_, index) => APPLICATIONS[(index + rang) % APPLICATIONS.length]).flatMap(
      (application) =>
        (rang % 2 === 0 ? [true, false] : [false, true]).map((sonde) => ({
          tour: rang + 1,
          application,
          sonde,
        })),
    ),
  ).flat();
}

function servirPaquet({ application, sonde }, active) {
  const dossier = `paquets/${application}`;
  const descripteur = JSON.parse(readFileSync(`artifacts/${dossier}/application.json`, "utf8"));
  if (sonde) descripteur.boot.cmdline += " mesure_chargement_rails=1";
  if (active !== application) {
    if (active !== null) {
      renameSync("artifacts/reference-image", `artifacts/paquets/${active}/reference-image`);
    }
    renameSync(`artifacts/${dossier}/reference-image`, "artifacts/reference-image");
  }
  writeFileSync("artifacts/application.json", JSON.stringify(descripteur));
}

function relayerLeJournal() {
  const chemin = "src/vm/boot-de-reference.mjs";
  const original = readFileSync(chemin, "utf8");
  const repere = "      if (guestLog.length < 200) guestLog.push(ligne);";
  if (original.split(repere).length !== 2)
    throw new Error("relais du journal introuvable ou répété");
  const trace = `      if (ligne.startsWith(${JSON.stringify(PREFIXE)})) globalThis.console.info(ligne);`;
  writeFileSync(chemin, original.replace(repere, `${repere}\n${trace}`));
  return () => writeFileSync(chemin, original);
}

function observer(sonde) {
  return (page) => {
    const morceaux = [];
    let fin;
    const livraison = new Promise((resoudre) => {
      fin = resoudre;
    });
    page.on("console", (message) => {
      const texte = message.text();
      if (!texte.startsWith(PREFIXE)) return;
      const contenu = texte.slice(PREFIXE.length);
      if (contenu === "fin") fin(true);
      else morceaux.push(contenu);
    });
    return async () => {
      if (!sonde && morceaux.length === 0) return {};
      if (!sonde) return { erreurTrace: "la sonde a émis dans le bras sans sonde" };
      const delai = new AbortController();
      try {
        const recue = await Promise.race([
          livraison,
          attendre(30_000, false, { signal: delai.signal }),
        ]);
        if (!recue) return { erreurTrace: `trace incomplète, ${morceaux.length} fragments` };
        const octets = Buffer.from(morceaux.join(""), "base64");
        return { trace: gunzipSync(octets, { maxOutputLength: 2_000_000 }).toString("utf8") };
      } catch (erreur) {
        return { erreurTrace: erreur.message };
      } finally {
        delai.abort();
      }
    };
  };
}

function verifier(essai) {
  if (essai.echec) throw new Error(essai.echec);
  if (essai.instantaneUtilise !== false) throw new Error("démarrage à froid non prouvé");
  if (essai.erreurTrace) throw new Error(essai.erreurTrace);
  if (!Number.isFinite(essai.etapes?.chargementDeRailsMs)) {
    throw new Error("durée navigateur absente");
  }
  if (!essai.sonde) return null;
  if (!essai.trace) throw new Error("trace absente");
  return lireTrace(essai.trace);
}

function analyser(rapport) {
  const exclusions = [];
  const exploits = new Map();
  for (const essai of rapport.essais) {
    try {
      exploits.set(essai, verifier(essai));
    } catch (erreur) {
      exclusions.push({
        tour: essai.tour,
        application: essai.application,
        sonde: essai.sonde,
        motif: erreur.message,
      });
    }
  }
  const traces = [...exploits.values()].filter(Boolean);
  if (traces.length === 0) return { exclusions };
  const socle = socleObserve(traces);
  const attributions = new Map();
  const duree = (essai) => essai.etapes.chargementDeRailsMs;
  for (const [essai, trace] of exploits) {
    if (trace === null) continue;
    try {
      attributions.set(essai, attribuer(trace, socle, duree(essai)));
    } catch (erreur) {
      exclusions.push({
        tour: essai.tour,
        application: essai.application,
        sonde: true,
        motif: erreur.message,
      });
    }
  }
  return {
    exclusions,
    socle: Object.fromEntries([...socle.gemmes].map(([nom, versions]) => [nom, [...versions]])),
    applications: Object.fromEntries(
      APPLICATIONS.map((nom) => {
        const essais = [...exploits.keys()].filter((essai) => essai.application === nom);
        const paires = essais.flatMap((avec) => {
          const attribution = attributions.get(avec);
          const sans = essais.find((essai) => !essai.sonde && essai.tour === avec.tour);
          if (!attribution || !sans) return [];
          return [{ tour: avec.tour, attribution, coutMs: duree(avec) - duree(sans) }];
        });
        return [
          nom,
          {
            attributions: essais.flatMap((essai) =>
              attributions.has(essai) ? [{ tour: essai.tour, ...attributions.get(essai) }] : [],
            ),
            paires: paires.map(({ tour, coutMs }) => ({ tour, coutMs })),
            statistiques: paires.length === 0 ? null : resumerPaires(paires),
          },
        ];
      }),
    ),
  };
}

function resumerPaires(paires) {
  const resumer = (lire) => statistiques(paires.map(lire));
  return {
    coutMs: resumer((paire) => paire.coutMs),
    coutAbsoluMaxMs: Math.max(...paires.map((paire) => Math.abs(paire.coutMs))),
    totalMs: resumer((paire) => paire.attribution.totalMs),
    ecartHorlogesMs: resumer((paire) => paire.attribution.ecartHorlogesMs),
    attenteSanteMs: resumer((paire) => paire.attribution.attenteSanteMs),
    lectures: Object.fromEntries(
      ["parComposant", "stricte"].map((lecture) => [
        lecture,
        {
          ...Object.fromEntries(
            ["communMs", "propreMs", "communPourcent", "proprePourcent"].map((champ) => [
              champ,
              resumer((paire) => paire.attribution.lectures[lecture][champ]),
            ]),
          ),
          seuil85: verdictSeuil(paires, lecture, 85),
          seuil90: verdictSeuil(paires, lecture, 90),
        },
      ]),
    ),
  };
}

async function mesurer(mode) {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted") {
    throw new Error("mesure autorisée uniquement sur un exécutant hébergé par GitHub");
  }
  const pilote = [
    { tour: 0, application: "home-hq", sonde: true },
    { tour: 0, application: "reference", sonde: true },
  ];
  const rapport = {
    mode,
    protocole: PROTOCOLE,
    revision: process.env.GITHUB_SHA,
    execution: process.env.GITHUB_RUN_ID,
    machine: { processeur: cpus()[0].model, coeurs: cpus().length, memoireOctets: totalmem() },
    navigateur: null,
    essais: [],
  };
  mkdirSync("reports/mesures", { recursive: true });
  const ecrire = () =>
    writeFileSync("reports/mesures/chargement-rails.json", JSON.stringify(rapport, null, 2) + "\n");
  ecrire();
  const restaurer = relayerLeJournal();
  let banc;
  try {
    banc = await ouvrirBanc();
    rapport.navigateur = await banc.preparer();
    let active = null;
    for (const contexte of mode === "mise-au-point" ? pilote : ordreDesEssais()) {
      servirPaquet(contexte, active);
      active = contexte.application;
      const mesure = await banc.essayer(observer(contexte.sonde)).catch((erreur) => ({
        echec: erreur.message,
      }));
      rapport.essais.push({ ...contexte, ...mesure });
      ecrire();
      const { trace, ...bilan } = mesure;
      process.stdout.write(
        JSON.stringify({ ...contexte, ...bilan, octetsTrace: trace?.length }) + "\n",
      );
    }
    const resultat = analyser(rapport);
    writeFileSync(
      "reports/mesures/chargement-rails-analyse.json",
      JSON.stringify(resultat, null, 2) + "\n",
    );
    if (resultat.exclusions.length > 0) {
      process.stderr.write(JSON.stringify(resultat.exclusions, null, 2) + "\n");
      process.exitCode = 1;
    }
  } finally {
    banc?.fermer();
    restaurer();
  }
}

const [commande, fichier] = process.argv.slice(2);
if (commande === "--analyser") {
  process.stdout.write(
    JSON.stringify(analyser(JSON.parse(readFileSync(fichier, "utf8"))), null, 2) + "\n",
  );
} else if (["mise-au-point", "serie"].includes(commande)) {
  await mesurer(commande);
}
