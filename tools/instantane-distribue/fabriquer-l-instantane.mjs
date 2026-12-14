#!/usr/bin/env node
// FABRIQUE l'instantané distribué d'une distribution (#349, ADR 0058).
//
//     node tools/instantane-distribue/fabriquer-l-instantane.mjs \
//       --descripteur artifacts/application-froid.json --sortie artifacts/application.json
//
// Le boot de FABRICATION est un premier démarrage de coffre, joué sous Node par les modules mêmes de
// la coquille : disque système composé par `acquerirLeDisqueSysteme`, session de
// `reference-guest-session.mjs` (pont de durabilité compris), même émulateur, même ligne de commande.
// Seul le disque de données diffère : la graine en mémoire, dont les blocs écrits sont ENREGISTRÉS.
//
//  1. boot à froid jusqu'à la première réponse de Rails, puis une requête de chauffe (`GET /`) ;
//  2. `preparer-capture` : la barrière du guest est posée, le secret de fabrication effacé du disque,
//     les écritures synchronisées ;
//  3. capture de l'état v86 ; le delta du disque de données est ce que l'enregistreur a vu ;
//  4. les deux fichiers sont compressés (gzip 9), hachés, rangés à côté des artefacts, et le
//     descripteur reçoit `instantane` : les deux morceaux et la LIAISON.
//
// Le secret de fabrication reste dans la mémoire distribuée — elle est publique, comme la graine —, et
// il n'est jamais SERVI : le crochet `secret` en tire un neuf avant la première requête.

import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";

import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { liaisonPresente } from "../../src/vm/instantane-distribue/liaison.mjs";
import { createReferenceGuestSession } from "../../src/vm/reference-guest-session.mjs";
import { chargeMachine, lireLaDistribution } from "./distribution-locale.mjs";
import { creerEnregistreurDeDonnees } from "./enregistreur-de-donnees.mjs";

const DELAI_DU_BOOT_MS = 900_000;
const REPOS_AVANT_CAPTURE_MS = 3_000;

function option(nom) {
  const rang = process.argv.indexOf(nom);
  if (rang === -1 || process.argv[rang + 1] === undefined) throw new Error(`${nom} est exigé`);
  return process.argv[rang + 1];
}

const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

/** Compresse, hache et range un morceau ; rend son entrée de descripteur. */
function ranger(dossier, prefixe, extension, brut) {
  const empreinte = sha256(brut);
  const nom = `${prefixe}-${empreinte.slice(0, 8)}.${extension}.gz`;
  const compresse = gzipSync(brut, { level: 9 });
  ecrireAtomiquement(join(dossier, nom), compresse);
  return {
    nom,
    octets: brut.byteLength,
    sha256: empreinte,
    compression: "gzip",
    transfertOctets: compresse.byteLength,
  };
}

async function booterEtCapturer(distribution, cmdline, journalDuGuest) {
  const enregistreur = creerEnregistreurDeDonnees(distribution.graine);
  // Même pour un descripteur v4, la session publique ne reçoit aucune déclaration ni valeur.
  const session = createReferenceGuestSession({
    V86: distribution.V86,
    artifacts: distribution.artifacts,
    appAdapter: enregistreur,
    journal: new BlockJournal(),
    cmdline,
    memoryBytes: distribution.descripteur.boot.memoireOctets,
    onJournal: (ligne) => journalDuGuest.push(ligne),
  });
  const mesures = {};
  const debut = performance.now();
  try {
    await session.boot();
    await session.awaitHealth({ totalTimeoutMs: DELAI_DU_BOOT_MS });
    mesures.bootFroidJusquaPremiereReponseMs = Math.round(performance.now() - debut);
    const chauffe = await session.request("GET", "/", { headers: [["Host", "127.0.0.1"]] });
    mesures.chauffe = { statut: chauffe.statut };
    mesures.preparation = await session.controle("preparer-capture");
    if (mesures.preparation.retenues !== true || mesures.preparation.secretEfface !== true) {
      throw new Error("Le guest n'a pas confirmé la préparation de la capture publique.");
    }
    await new Promise((r) => setTimeout(r, REPOS_AVANT_CAPTURE_MS));
    const etat = await session.capturer();
    mesures.deltaRootfsOctets = session.deltaRootfsOctets();
    mesures.blocsDeDonneesEcrits = enregistreur.blocsEcrits();
    return { etat, delta: enregistreur.delta(), mesures };
  } finally {
    session.stop();
  }
}

/** Remplace un fichier complet sur le même système de fichiers, après l'écriture. */
function ecrireAtomiquement(sortie, contenu) {
  const temporaire = mkdtempSync(join(dirname(sortie), ".instantane-"));
  const chemin = join(temporaire, "fichier");
  try {
    writeFileSync(chemin, contenu);
    renameSync(chemin, sortie);
  } finally {
    rmSync(temporaire, { recursive: true, force: true });
  }
}

async function fabriquer() {
  const entree = option("--descripteur");
  const sortie = option("--sortie");
  const distribution = await lireLaDistribution(entree);
  const { descripteur, dossier, manifesteV86 } = distribution;
  // La ligne de commande d'un PREMIER démarrage : aucun schéma de coffre à ajouter (ADR 0042).
  const cmdline = descripteur.boot.cmdline;
  const rapport = { chargeAvant: await chargeMachine() };
  const journalDuGuest = [];
  const { etat, delta, mesures } = await booterEtCapturer(distribution, cmdline, journalDuGuest);
  Object.assign(rapport, mesures, { chargeApres: await chargeMachine() });
  const prefixe = `${descripteur.application.id}-${descripteur.application.version}-instantane`;
  const instantane = {
    etat: ranger(dossier, prefixe, "v86", etat),
    delta: ranger(dossier, `${prefixe}-delta`, "bin", delta),
    liaison: liaisonPresente({ descripteur, cmdline, manifesteV86 }),
  };
  // Le descripteur référence les deux morceaux seulement une fois leur écriture terminée.
  ecrireAtomiquement(sortie, `${JSON.stringify({ ...descripteur, instantane }, null, 2)}\n`);
  rapport.instantane = { etat: instantane.etat, delta: instantane.delta };
  rapport.journalFin = journalDuGuest.slice(-6);
  process.stdout.write(`${JSON.stringify(rapport, null, 2)}\n`);
}

await fabriquer();
process.exit(0);
