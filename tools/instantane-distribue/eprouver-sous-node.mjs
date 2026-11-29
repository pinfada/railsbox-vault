#!/usr/bin/env node
// ÉPROUVE sous Node l'instantané distribué d'une distribution (#349, ADR 0058) : la restauration par
// le CHEMIN DE LA COQUILLE, et l'unicité jusque dans les fils de Puma.
//
//     node tools/instantane-distribue/eprouver-sous-node.mjs --descripteur artifacts/application.json \
//       [--restaurations 2] [--sans-crochets]
//
// Chaque restauration part d'un volume NEUF : un `MemoryBlockBackend` qui reçoit la graine, puis
// `preparerLaRepriseDistribuee` (téléchargement, empreintes, delta appliqué, adaptateur armé), puis
// la session de la coquille, la restauration, `jouerLesCrochets`, et deux `GET /`.
//
// Ce qui est relevé pour chaque restauration :
//  - les condensats et l'aléa que rendent les crochets (noyau, Ruby, OpenSSL dans le fil du crochet) ;
//  - l'IV du cookie de session chiffré et le jeton CSRF de la page, tirés dans un fil de PUMA créé
//    AVANT l'instantané : c'est l'épreuve du constat c (le DRBG d'OpenSSL de chaque fil) ;
//  - le temps de la restauration à la première réponse.
//
// `--sans-crochets` est l'épreuve ROUGE : la barrière tombe sans réensemencer. Les IV et les jetons
// doivent alors être IDENTIQUES d'une restauration à l'autre — sinon l'épreuve ne prouverait rien.

import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { createFaultPlan } from "../../src/vm/fault-plan.mjs";
import { jouerLesCrochets } from "../../src/vm/instantane-distribue/crochets.mjs";
import {
  distributionPourCeDemarrage,
  preparerLaRepriseDistribuee,
} from "../../src/vm/instantane-distribue/reprise-distribuee.mjs";
import { openMemoryVolume } from "../../src/vm/memory-block-backend.mjs";
import { createReferenceGuestSession } from "../../src/vm/reference-guest-session.mjs";
import { createV86BufferAdapter } from "../../src/vm/v86-buffer-adapter.mjs";
import { chargeMachine, lireLaDistribution } from "./distribution-locale.mjs";

const lire = (nom, defaut) => {
  const rang = process.argv.indexOf(nom);
  return rang === -1 ? defaut : process.argv[rang + 1];
};
const SANS_CROCHETS = process.argv.includes("--sans-crochets");
const ms = (t) => Math.round(performance.now() - t);

async function volumeSurLaGraine(graine, journal) {
  const backend = openMemoryVolume({
    name: `epreuve-${Math.random()}`,
    size: graine.byteLength,
    journal,
    faults: createFaultPlan(),
    flushDelay: 0,
  });
  await backend.write(0, graine);
  await backend.flush();
  return backend;
}

/** Ce que la page sert de tiré dans un fil de Puma : l'IV du cookie chiffré, le jeton CSRF. */
function aleaDeLaPage(reponse) {
  const cookie = String(reponse.entetes["set-cookie"] ?? "");
  const valeur = decodeURIComponent(cookie.split(";")[0].split("=").slice(1).join("="));
  const [, iv = null] = valeur.split("--");
  const html = new TextDecoder().decode(reponse.corps);
  const csrf = /name="csrf-token" content="([^"]+)"/.exec(html)?.[1] ?? null;
  return { statut: reponse.statut, ivDuCookie: iv, csrf };
}

async function restaurer(cheminDuDescripteur) {
  const distribution = await lireLaDistribution(cheminDuDescripteur);
  const { descripteur } = distribution;
  const journal = new BlockJournal();
  const journalDuGuest = [];
  const backend = await volumeSurLaGraine(distribution.graine, journal);
  const adapter = createV86BufferAdapter({ backend, onFatal: () => {}, liaisonDeVolume: null });
  const cmdline = descripteur.boot.cmdline;
  const options = distributionPourCeDemarrage({
    descripteur,
    cmdline,
    manifesteV86: distribution.manifesteV86,
    installee: true,
  });
  const prepare = await preparerLaRepriseDistribuee({
    ...options,
    recuperer: distribution.recuperer,
    backend,
    adapter,
  });
  if (!prepare.utilise) throw new Error(`instantané écarté : ${prepare.motif}`);
  const session = createReferenceGuestSession({
    V86: distribution.V86,
    artifacts: distribution.artifacts,
    appAdapter: adapter,
    journal,
    cmdline,
    memoryBytes: descripteur.boot.memoireOctets,
    onJournal: (ligne) => journalDuGuest.push(ligne),
  });
  const t0 = performance.now();
  await session.boot({ etatARestaurer: prepare.etat, retenir: true });
  const crochets = SANS_CROCHETS
    ? (await session.controle("liberer"), session.libererLesRequetes(), null)
    : await jouerLesCrochets(session).catch((erreur) => {
        process.stderr.write(`${journalDuGuest.slice(-30).join("\n")}\n`);
        throw erreur;
      });
  const accueil = await session.request("GET", "/", { headers: [["Host", "127.0.0.1"]] });
  const restaurationJusquaPremiereReponseMs = ms(t0);
  const seconde = await session.request("GET", "/", { headers: [["Host", "127.0.0.1"]] });
  session.stop();
  return {
    restaurationJusquaPremiereReponseMs,
    telechargementMs: prepare.telechargementMs,
    deltaMs: prepare.deltaMs,
    crochets,
    premiere: aleaDeLaPage(accueil),
    seconde: aleaDeLaPage(seconde),
  };
}

const descripteur = lire("--descripteur", "artifacts/application.json");
const nombre = Number(lire("--restaurations", "2"));
const rapport = { sansCrochets: SANS_CROCHETS, chargeAvant: await chargeMachine(), essais: [] };
for (let essai = 0; essai < nombre; essai += 1) rapport.essais.push(await restaurer(descripteur));
rapport.chargeApres = await chargeMachine();
const valeurs = (cle) => rapport.essais.map((e) => e.premiere[cle]);
const distincts = (liste) => new Set(liste).size === liste.length;
rapport.verdict = {
  ivDistincts: distincts(valeurs("ivDuCookie")),
  csrfDistincts: distincts(valeurs("csrf")),
  secretsDistincts: SANS_CROCHETS ? null : distincts(rapport.essais.map((e) => e.crochets.secret)),
};
process.stdout.write(`${JSON.stringify(rapport, null, 2)}\n`);
process.exit(0);
