import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { setTimeout as attendre } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

import { ouvrirBanc } from "../mesurer-premier-demarrage.mjs";
import {
  attribuer,
  attribuerSelonVierge,
  inventaireVierge,
  lireTrace,
  socleObserve,
  statistiques,
  verdictBornes,
  verdictSeuil,
  verifierHorloge,
} from "./attribuer.mjs";

const APPLICATIONS = ["vierge", "reference", "home-hq"];
const PROTOCOLE = "f248848";
const AMENDEMENT = "6411235";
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

function duree(essai) {
  return essai.etapes.chargementDeRailsMs;
}

function verifier(essai) {
  if (essai.echec) throw new Error(essai.echec);
  if (essai.instantaneUtilise !== false) throw new Error("démarrage à froid non prouvé");
  if (essai.erreurTrace) throw new Error(essai.erreurTrace);
  if (!Number.isFinite(essai.etapes?.chargementDeRailsMs) || duree(essai) <= 0) {
    throw new Error("durée navigateur absente");
  }
  if (!essai.sonde) return null;
  if (!essai.trace) throw new Error("trace absente");
  const trace = lireTrace(essai.trace);
  verifierHorloge(trace, duree(essai));
  if (
    trace.fichiers.length === 0 ||
    !trace.appels.some((a) => a.type === "initialiseur" && a.chemin)
  )
    throw new Error("inventaire chargé ou origine des initialiseurs absent");
  return trace;
}

export function comparerSansSonde(essais, vierges) {
  const tours = essais.flatMap((essai) => {
    const vierge = vierges.find((temoin) => temoin.tour === essai.tour);
    if (vierge === undefined) return [];
    return [
      {
        tour: essai.tour,
        rapportPourcent: (100 * duree(vierge)) / duree(essai),
        ecartMs: duree(essai) - duree(vierge),
      },
    ];
  });
  const rapports = tours.map(({ rapportPourcent }) => rapportPourcent);
  const bornes = rapports.map((rapport) => ({ min: rapport, max: rapport }));
  return {
    tours,
    statistiques: tours.length
      ? {
          rapportPourcent: statistiques(rapports),
          ecartMs: statistiques(tours.map(({ ecartMs }) => ecartMs)),
          seuil85: verdictBornes(bornes, 85),
          seuil90: verdictBornes(bornes, 90),
        }
      : null,
  };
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
  const socle = traces.length === 0 ? null : socleObserve(traces);
  const vierges = [...exploits].filter(([essai, trace]) => essai.application === "vierge" && trace);
  const inventaire = inventaireVierge(vierges.map(([, trace]) => trace));
  const pureteMinimalePourcent = 90;
  const attributions = new Map();
  for (const [essai, trace] of exploits) {
    if (trace === null) continue;
    const attribution = attribuer(trace, socle, duree(essai));
    if (inventaire.size > 0)
      attribution.lectures.socleVierge = attribuerSelonVierge(trace, inventaire);
    attributions.set(essai, attribution);
  }
  const puretes = vierges.map(
    ([essai]) => attributions.get(essai).lectures.socleVierge.communPourcent,
  );
  const controleVierge = {
    pureteMinimalePourcent,
    valeursObserveesPourcent: puretes,
    valide: puretes.length === 6 && puretes.every((part) => part >= pureteMinimalePourcent),
  };
  const controleMiseAuPoint =
    rapport.mode === "mise-au-point"
      ? {
          essais: [...attributions].map(([essai, attribution]) => ({
            application: essai.application,
            pageServie: Boolean(essai.pageServie),
            communPourcent: attribution.lectures.socleVierge?.communPourcent ?? null,
            plusGrandTrouMs: Math.max(
              0,
              ...(attribution.lectures.socleVierge?.trousAvantEcoute ?? []).map(
                (trou) => trou.dureeMs,
              ),
            ),
          })),
        }
      : null;
  if (controleMiseAuPoint !== null) {
    controleMiseAuPoint.valide =
      controleMiseAuPoint.essais.length === 2 &&
      puretes.length === 1 &&
      puretes[0] >= pureteMinimalePourcent &&
      controleMiseAuPoint.essais.every(
        (essai) => essai.pageServie && essai.plusGrandTrouMs <= 1000,
      );
  }
  const sansSonde = [...exploits.keys()].filter((essai) => !essai.sonde);
  const viergesSansSonde = sansSonde.filter((essai) => essai.application === "vierge");
  return {
    exclusions,
    socle: Object.fromEntries(
      [...(socle?.gemmes ?? [])].map(([nom, versions]) => [nom, [...versions]]),
    ),
    inventaireVierge: Object.fromEntries(inventaire),
    controleVierge,
    controleMiseAuPoint,
    applications: Object.fromEntries(
      APPLICATIONS.map((nom) => {
        const essais = [...exploits.keys()].filter((essai) => essai.application === nom);
        const essaisSansSonde = essais.filter((essai) => !essai.sonde);
        const dispersion = essaisSansSonde.length ? statistiques(essaisSansSonde.map(duree)) : null;
        const differenceVierge = comparerSansSonde(essaisSansSonde, viergesSansSonde);
        const paires = essais.flatMap((avec) => {
          const attribution = attributions.get(avec);
          const sans = essaisSansSonde.find((essai) => essai.tour === avec.tour);
          if (!attribution || !sans) return [];
          return [{ tour: avec.tour, attribution, coutMs: duree(avec) - duree(sans) }];
        });
        const resume = paires.length === 0 ? null : resumerPaires(paires, controleVierge.valide);
        const verdict = (seuil) => {
          const difference = differenceVierge.statistiques?.[`seuil${seuil}`];
          const parSource = resume?.lectures.socleVierge?.[`seuil${seuil}`];
          return difference !== undefined && difference === parSource ? difference : "indéterminé";
        };
        return [
          nom,
          {
            attributions: essais.flatMap((essai) =>
              attributions.has(essai) ? [{ tour: essai.tour, ...attributions.get(essai) }] : [],
            ),
            paires: paires.map(({ tour, coutMs }) => ({ tour, coutMs })),
            sansSondeMs:
              dispersion === null
                ? null
                : { ...dispersion, amplitude: dispersion.max - dispersion.min },
            differenceVierge,
            statistiques: resume,
            verdict: { seuil85: verdict(85), seuil90: verdict(90) },
          },
        ];
      }),
    ),
  };
}

export function resumerPaires(paires, controleValide) {
  const resumer = (lire) => statistiques(paires.map(lire));
  return {
    coutMs: resumer((paire) => paire.coutMs),
    coutAbsoluMaxMs: Math.max(...paires.map((paire) => Math.abs(paire.coutMs))),
    totalMs: resumer((paire) => paire.attribution.totalMs),
    ecartHorlogesMs: resumer((paire) => paire.attribution.ecartHorlogesMs),
    attenteSanteMs: resumer((paire) => paire.attribution.attenteSanteMs),
    lectures: Object.fromEntries(
      Object.keys(paires[0].attribution.lectures).map((lecture) => [
        lecture,
        {
          ...Object.fromEntries(
            Object.keys(paires[0].attribution.lectures[lecture])
              .filter(
                (champ) =>
                  typeof paires[0].attribution.lectures[lecture][champ] === "number" &&
                  (champ.endsWith("Ms") || champ.endsWith("Pourcent")),
              )
              .map((champ) => [
                champ,
                resumer((paire) => paire.attribution.lectures[lecture][champ]),
              ]),
          ),
          ...(lecture === "socleVierge" && {
            eagerLoadMs: Object.fromEntries(
              ["application", "gemmes", "reste"].map((part) => [
                part,
                resumer((paire) => paire.attribution.lectures.socleVierge.eagerLoadMs[part]),
              ]),
            ),
          }),
          seuil85:
            lecture === "socleVierge" && !controleValide
              ? "indéterminé"
              : verdictSeuil(paires, lecture, 85),
          seuil90:
            lecture === "socleVierge" && !controleValide
              ? "indéterminé"
              : verdictSeuil(paires, lecture, 90),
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
    { tour: 0, application: "vierge", sonde: true },
    { tour: 0, application: "home-hq", sonde: true },
  ];
  const rapport = {
    mode,
    protocole: PROTOCOLE,
    amendement: AMENDEMENT,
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
    banc = await ouvrirBanc({ jusquaSante: true, verifierAffichage: mode === "mise-au-point" });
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
    if (resultat.exclusions.length > 0 || resultat.controleMiseAuPoint?.valide === false) {
      process.stderr.write(
        JSON.stringify(
          {
            exclusions: resultat.exclusions,
            controleMiseAuPoint: resultat.controleMiseAuPoint,
          },
          null,
          2,
        ) + "\n",
      );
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
