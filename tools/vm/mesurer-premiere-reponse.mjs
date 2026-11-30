// Mesure le boot à FROID d'un paquet quelconque, jusqu'à sa PREMIÈRE réponse HTTP (#361).
//
//   node tools/vm/mesurer-premiere-reponse.mjs [--essais=3] [--chemin=/] [--etiquette=nom]
//
// `mesurer-boot.mjs` attend `/vault/health` et l'invariant : deux routes de l'application de
// RÉFÉRENCE. Une application extérieure n'en a aucune (#351). Ce banc attend donc ce que la sonde de
// la coquille attend (`src/vm/sonde-de-demarrage.mjs`) : TOUTE réponse HTTP, quel que soit son
// statut. Le pont série ne rend une réponse que si Puma en a rendu une ; avant, il rend une erreur.
//
// Le paquet booté est celui du manifeste : `npm run app:paquet -- --source …` puis
// `npm run image:manifest`. Le rapport va dans `reports/vm/`, avec l'environnement de la machine.
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";

import { CHEMIN_MANIFESTE, RACINE_DEPOT, demarrerVm, pause } from "./boot-reference.mjs";

/** p50 au plus proche rang, et l'étendue : trois essais ne permettent pas d'affirmer plus. */
function resumer(valeurs) {
  const triees = [...valeurs].sort((gauche, droite) => gauche - droite);
  return {
    n: triees.length,
    p50: triees[Math.ceil(triees.length / 2) - 1],
    min: triees[0],
    max: triees.at(-1),
  };
}

/**
 * Les JALONS du boot, lus dans le flux série : ce qui précède l'application (noyau, montages,
 * PostgreSQL), Bundler et Puma (hors de portée de Bootsnap), puis le chargement de Rails (sous
 * Bootsnap). Sur une machine partagée, le premier sert de TÉMOIN : aucun paquet n'y touche, et
 * s'il bouge, c'est la machine qui a bougé.
 */
const JALONS = Object.freeze({
  lancement: /\[init\] lancement de l'application/,
  puma: /Puma starting/,
  ecoute: /Listening on/,
});

function jalonsDu(journal) {
  return Object.fromEntries(
    Object.entries(JALONS).map(([nom, motif]) => [
      nom,
      journal.find((entree) => motif.test(entree.ligne))?.t ?? null,
    ]),
  );
}

const BUDGET_MS = Number.parseInt(process.env.VAULT_VM_BUDGET_MS ?? "1200000", 10);
const INTERVALLE_MS = 2_000;
const DELAI_SONDE_MS = 5_000;

function option(nom, defaut) {
  return (
    process.argv.find((argument) => argument.startsWith(`--${nom}=`))?.slice(nom.length + 3) ??
    defaut
  );
}

/** UN boot à froid : la durée jusqu'à la première réponse, et ce que le guest a dit en chemin. */
async function essai({ manifeste, chemin }) {
  const journal = [];
  const debut = Date.now();
  const vm = await demarrerVm({
    manifeste,
    surJournal: (ligne) => journal.push({ t: Date.now() - debut, ligne }),
  });
  try {
    while (Date.now() - debut < BUDGET_MS) {
      try {
        const reponse = await vm.requete("GET", chemin, {
          delaiMs: DELAI_SONDE_MS,
          entetes: [["Accept", "text/html"]],
        });
        return { premiereReponseMs: Date.now() - debut, statut: reponse.statut, journal };
      } catch {
        await pause(INTERVALLE_MS);
      }
    }
    throw new Error(
      `aucune réponse à GET ${chemin} en ${Math.round(BUDGET_MS / 1000)} s ; dernières lignes :\n` +
        journal
          .slice(-20)
          .map((entree) => entree.ligne)
          .join("\n"),
    );
  } finally {
    await vm.arreter();
  }
}

const manifeste = JSON.parse(await readFile(CHEMIN_MANIFESTE, "utf8"));
const essais = Number.parseInt(option("essais", "3"), 10);
if (!Number.isInteger(essais) || essais < 1) {
  console.error("nombre d'essais invalide");
  process.exit(64);
}
const chemin = option("chemin", "/");
const etiquette = option("etiquette", manifeste.boot.paquet ?? "paquet");

const releves = [];
for (let numero = 1; numero <= essais; numero += 1) {
  const { premiereReponseMs, statut, journal } = await essai({ manifeste, chemin });
  console.log(
    `essai ${numero}/${essais} : ${(premiereReponseMs / 1000).toFixed(1)} s (HTTP ${statut})`,
  );
  releves.push({
    essai: numero,
    premiereReponseMs,
    statut,
    jalons: jalonsDu(journal),
    journal: journal.slice(-40),
  });
  // Le ramasse-miettes libère l'émulateur précédent avant le suivant.
  await pause(5_000);
}

const rapport = {
  mesureLe: new Date().toISOString(),
  etiquette,
  chemin,
  environnement: {
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`,
    cpus: cpus().length,
    modeleCpu: cpus()[0]?.model ?? null,
    memoireTotaleOctets: totalmem(),
  },
  paquet: manifeste.boot.paquet ?? null,
  resume: resumer(releves.map((releve) => releve.premiereReponseMs)),
  essais: releves,
};
const dossier = join(RACINE_DEPOT, "reports", "vm");
mkdirSync(dossier, { recursive: true });
const sortie = join(dossier, `premiere-reponse-${etiquette.replace(/[^\w.-]+/g, "_")}.json`);
writeFileSync(sortie, `${JSON.stringify(rapport, null, 2)}\n`, "utf8");
console.log(
  `p50 ${(rapport.resume.p50 / 1000).toFixed(1)} s · min ${(rapport.resume.min / 1000).toFixed(1)} s · ` +
    `max ${(rapport.resume.max / 1000).toFixed(1)} s — ${sortie}`,
);
