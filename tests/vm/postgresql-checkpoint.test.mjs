// E3 (#505, épique #343) : l'onglet meurt PENDANT un checkpoint de PostgreSQL. La base repart-elle
// intacte, sans perdre une écriture acquittée ?
//
// ## Ce que l'épreuve fait
//
// Le guest écrit des notes, publie un premier checkpoint, modifie ses pages, puis lance un second
// checkpoint pendant que d'autres notes sont acquittées. Chaque commande d'écriture du disque de
// données est enregistrée, avec les barrières et les lignes du serveur. La coupure est choisie dans
// cette suite : après « checkpoint starting », avant l'écriture de `pg_control` qui publie la fin.
// Le disque coupé reboote à froid ; PostgreSQL rejoue son journal, les notes acquittées sont relues,
// `pg_amcheck` lit les tables et les index, `pg_checksums` lit tous les fichiers.
//
// ## Deux coupures, et ce qui les distingue
//
//  - DÉCHIRÉE : la commande s'arrête au milieu d'une page de 8 Kio. C'est le banc qui la FABRIQUE ;
//    un disque réel peut la produire, un coffre non (voir le point suivant) ;
//  - À UNE BARRIÈRE : tout ce qui suit cette barrière est perdu. C'est ce qu'un COFFRE retient :
//    ses écritures vont dans une génération, validée d'un bloc par la barrière (ADR 0014). Le vrai
//    backend le montre ici sur la commande même que le banc déchire.
//
// Le TÉMOIN joue les deux sous `full_page_writes=off`. Déchirée, la page est abîmée et PostgreSQL
// refuse de partir ; à la barrière, la base est saine. C'est donc bien la déchirure qui abîme, et
// `full_page_writes` qui la répare.
//
// ## Ce qu'elle ne prouve pas
//
// Chaque coupure conserve TOUTES les commandes qui la précèdent, dans l'ordre. Ni une perte partielle,
// ni un réordonnancement par le cache volatil d'un disque ne sont joués, et seules trois barrières du
// checkpoint le sont. Une barrière entre les deux moitiés d'une page reste possible en théorie ; sa
// fréquence n'est pas mesurée ; `full_page_writes=on` la couvre.
//
// Le checkpoint est demandé par `CHECKPOINT`, pas par `checkpoint_timeout` ni `max_wal_size`. L'OPFS
// d'un navigateur n'est pas exercé : le backend tourne sur le double calibré du dépôt.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { CLE_DE_TEST } from "../../src/vm/cle-de-volume.mjs";
import { FAULT_KINDS, createFaultPlan } from "../../src/vm/fault-plan.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-block-backend.mjs";
import { STORAGE_ERROR_CODES } from "../../src/vm/storage-errors.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";
import {
  CHEMIN_MANIFESTE,
  DOSSIER_ARTEFACTS,
  demarrerVm,
  raisonDIndisponibilite,
} from "../../tools/vm/boot-reference.mjs";
import {
  DEMI_PAGE,
  PAGE,
  acquitteesAvant,
  barrieresDuCheckpoint,
  bornesDuCheckpoint,
  disqueApres,
  disqueDechire,
  jouerDansLeGuest,
  pagesDechirables,
  rejeuVerifie,
  releveDuRejeu,
  scriptDeReprise,
  scriptDuCheckpoint,
  sommeInscrite,
} from "../../tools/vm/postgresql-checkpoint.mjs";
import {
  GESTE_DU_TEMOIN,
  ID_DU_TEMOIN,
  attendreLesNotes,
  noteListee,
  reglagesLus,
} from "../../tools/vm/postgresql-temoin.mjs";

const BUDGET_BOOT_MS = Number.parseInt(process.env.VAULT_VM_BUDGET_MS ?? "1200000", 10);

function preparer() {
  const raison = raisonDIndisponibilite();
  if (raison !== null) return { raison };
  const manifeste = JSON.parse(readFileSync(CHEMIN_MANIFESTE, "utf8"));
  if (manifeste.application?.id !== ID_DU_TEMOIN) {
    return {
      raison: `le paquet servi est ${manifeste.application?.id ?? "inconnu"}, pas le témoin PostgreSQL : ${GESTE_DU_TEMOIN}`,
    };
  }
  return { manifeste };
}

const { manifeste, raison } = preparer();
// Dans la CI, une épreuve ignorée serait un vert qui n'a rien mesuré : elle devient un échec.
if (raison !== undefined && process.env.VAULT_VM_EXIGER === "1") {
  throw new Error(`E3 exigée, mais ${raison}`);
}
const options = { skip: raison ?? false, timeout: 4 * BUDGET_BOOT_MS };

const bilan = [];
after(() => {
  for (const ligne of bilan) {
    process.stdout.write(`\n[postgresql-checkpoint] ${JSON.stringify(ligne)}\n`);
  }
});

/** Un passage enregistré, et les coupures qu'il permet. Un seul par configuration. */
const passages = new Map();
function passage(pleinesPages) {
  if (!passages.has(pleinesPages)) passages.set(pleinesPages, enregistrerUnPassage(pleinesPages));
  return passages.get(pleinesPages);
}

async function enregistrerUnPassage(pleinesPages) {
  const depart = new Uint8Array(readFileSync(join(DOSSIER_ARTEFACTS, manifeste.boot.graine)));
  const { suite, journal } = await jouerDansLeGuest({
    manifeste,
    donnees: depart.slice(),
    script: scriptDuCheckpoint({ pleinesPages }),
    delaiMs: BUDGET_BOOT_MS,
  });
  assert.equal(reglagesLus(journal)?.full_page_writes, pleinesPages ? "on" : "off");
  assert.equal(journal.includes("[postgresql] reglages conformes"), pleinesPages);

  const bornes = bornesDuCheckpoint(suite);
  const table = suite
    .find(({ genre, texte }) => genre === "ligne" && texte.startsWith("@@table "))
    .texte.slice("@@table ".length);
  const pages = pagesDechirables(depart, suite, bornes, table);
  // Les deux configurations déchirent le MÊME bloc : le premier de la table.
  assert.equal(pages[0]?.bloc, 0, "le checkpoint ne réécrit pas le premier bloc des notes");
  const barrieres = barrieresDuCheckpoint(suite, bornes);
  assert.ok(
    pages.some(({ rang }) => rang < barrieres.at(-1)?.rang),
    "aucune barrière du checkpoint ne suit l'écriture d'une page de notes",
  );
  bilan.push({
    pleinesPages,
    bornes,
    pagesDeNotesDechirables: pages.length,
    barrieres: barrieres.length,
    acquitteesPendantLeCheckpoint:
      acquitteesAvant(suite, bornes.fin).length - acquitteesAvant(suite, bornes.debut).length,
  });
  return { depart, suite, bornes, pages, barrieres };
}

/** Reboote `disque` à froid sous le lanceur LIVRÉ, et relève ce que PostgreSQL et ses outils disent. */
async function reprendre(disque, page = null) {
  const { journal } = await jouerDansLeGuest({
    manifeste,
    donnees: disque,
    script: scriptDeReprise(page),
    delaiMs: BUDGET_BOOT_MS,
  });
  const relues = new Set(
    journal.filter((l) => l.startsWith("@@relue ")).map((l) => l.slice("@@relue ".length)),
  );
  const codes = Object.fromEntries(
    journal.filter((l) => l.startsWith("@@code ")).map((l) => l.split(" ").slice(1)),
  );
  return { journal, relues, codes };
}

/**
 * `pg_amcheck` a contrôlé la table des notes et CHACUN de ses index, et n'a rien dit d'autre : en
 * mode bavard, toute ligne qui n'annonce pas un contrôle est un diagnostic. Rend le nombre d'objets.
 */
function exigerUnControleSansReproche(journal) {
  const sortie = journal.slice(
    journal.indexOf("@@amcheck") + 1,
    journal.findIndex((ligne) => ligne.startsWith("@@code amcheck ")),
  );
  const annonce =
    /^pg_amcheck: (including database|in database "vault": using amcheck|checking (heap table|btree index) ")/;
  assert.deepEqual(
    sortie.filter((ligne) => !annonce.test(ligne)),
    [],
    "pg_amcheck a dit autre chose que ses contrôles",
  );
  const index = journal.filter((l) => l.startsWith("@@index ")).map((l) => l.slice(8));
  assert.ok(index.includes("notes_pkey"), "le catalogue ne rend pas les index des notes");
  for (const attendu of [
    'pg_amcheck: checking heap table "vault.public.notes"',
    ...index.map((nom) => `pg_amcheck: checking btree index "vault.public.${nom}"`),
  ]) {
    assert.ok(sortie.includes(attendu), `contrôle absent : ${attendu}`);
  }
  return sortie.filter((ligne) => ligne.startsWith("pg_amcheck: checking ")).length;
}

/** La base est repartie, saine, avec toutes les notes acquittées. */
async function exigerUneBaseIntacte(nom, disque, acquittees, page = null) {
  const { journal, relues, codes } = await reprendre(disque, page);
  const dit = journal.slice(-60).join("\n");
  assert.deepEqual(
    codes,
    { demarrer: "0", verifier: "0", amcheck: "0", arreter: "0", checksums: "0" },
    `${nom}\n${dit}`,
  );
  assert.ok(
    journal.some((ligne) => /redo starts at/.test(ligne)),
    `${nom} : PostgreSQL n'a rien rejoué, la coupure n'en était pas une`,
  );
  assert.ok(journal.some((ligne) => /^Bad checksums: +0$/.test(ligne)));
  assert.deepEqual(
    acquittees.filter((note) => !relues.has(note)),
    [],
    `${nom} : notes acquittées perdues`,
  );
  bilan.push({
    coupure: nom,
    acquittees: acquittees.length,
    relues: relues.size,
    objetsControlesParAmcheck: exigerUnControleSansReproche(journal),
  });
  return journal;
}

/**
 * La page déchirée a été RESTAURÉE par la reprise. Deux constats : le premier enregistrement rejoué
 * qui touche ce bloc en porte l'image complète (`FPW`), et la moitié que la coupure avait laissée
 * périmée a changé sur le disque. PostgreSQL ne relit pas la page déchirée : il l'écrase.
 */
function exigerUnePageRestauree({ fichier, bloc, moities }, journal, disque, perimee) {
  const rejeu = rejeuVerifie(journal);
  const image = `rel ${fichier.replace(/^base/, "1663")} blk ${bloc} FPW`;
  assert.ok(
    rejeu[0]?.split(", ").some((reference) => reference.endsWith(image)),
    `le rejeu du bloc ${bloc} ne commence pas par son image complète :\n${rejeu[0]}`,
  );
  const restauree = disque.subarray(moities[1], moities[1] + DEMI_PAGE);
  assert.notDeepEqual(restauree, perimee, "la seconde moitié est restée celle d'avant");
  bilan.push({ pageRestauree: `${fichier} bloc ${bloc}`, premierRejeu: rejeu[0] });
}

for (const [laquelle, choisir] of [
  ["première", (pages) => pages[0]],
  ["dernière", (pages) => pages.at(-1)],
]) {
  test(
    `E3 : la ${laquelle} page de notes du checkpoint, déchirée, est réparée sans rien perdre d'acquitté`,
    options,
    async () => {
      const { depart, suite, pages } = await passage(true);
      const page = choisir(pages);
      const disque = disqueDechire(depart, suite, page);
      const perimee = disque.slice(page.moities[1], page.moities[1] + DEMI_PAGE);
      const journal = await exigerUneBaseIntacte(
        `livrée, page déchirée : ${page.fichier} bloc ${page.bloc}`,
        disque,
        acquitteesAvant(suite, page.rang),
        page,
      );
      // v86 écrit dans ce tampon même : après la reprise, il porte la page restaurée.
      exigerUnePageRestauree(page, journal, disque, perimee);
    },
  );
}

// Ce qu'un coffre retient d'une coupure est l'état à la barrière précédente. Trois instants DISTINCTS
// du même checkpoint : sa première barrière, la première qui suit une page de notes, et la dernière
// avant la publication.
const COUPURES_DU_COFFRE = {
  "première barrière": ({ barrieres }) => barrieres[0],
  "première barrière après une page de notes": ({ barrieres, pages }) => {
    const premiere = Math.min(...pages.map((page) => page.rang));
    return barrieres.find(({ rang }) => rang > premiere);
  },
  "dernière barrière": ({ barrieres }) => barrieres.at(-1),
};
for (const [laquelle, choisir] of Object.entries(COUPURES_DU_COFFRE)) {
  test(`E3 : ${laquelle} du checkpoint, la base du coffre est intacte`, options, async () => {
    const enregistre = await passage(true);
    const { depart, suite, pages } = enregistre;
    const rangs = Object.values(COUPURES_DU_COFFRE).map((choix) => choix(enregistre).rang);
    assert.equal(new Set(rangs).size, 3, `trois barrières distinctes attendues : ${rangs}`);
    const { rang, fin } = choisir(enregistre);
    const ecrites = pages.filter((page) => page.rang < rang).length;
    await exigerUneBaseIntacte(
      `livrée, ${laquelle}, rang ${rang} (${ecrites} pages de notes sur ${pages.length} déjà écrites)`,
      disqueApres(depart, suite, rang),
      // Tout ce qui est acquitté avant la barrière SUIVANTE : un accusé suppose sa barrière.
      acquitteesAvant(suite, fin),
    );
  });
}

test(
  "E3 : l'application rouvre la base coupée et montre la dernière note acquittée",
  options,
  async () => {
    const { depart, suite, pages } = await passage(true);
    const page = pages.at(-1);
    const journal = [];
    const vm = await demarrerVm({
      manifeste,
      donnees: disqueDechire(depart, suite, page),
      surJournal: (ligne) => journal.push(ligne),
    });
    try {
      await attendreLesNotes(vm, { delaiMs: BUDGET_BOOT_MS, journal });
      const derniere = acquitteesAvant(suite, page.rang).at(-1);
      assert.equal(await noteListee(vm, derniere), true, derniere);
    } finally {
      await vm.arreter();
    }
  },
);

test(
  "TÉMOIN : sous full_page_writes=off, la même déchirure abîme une page et l'épreuve le voit",
  options,
  async () => {
    const { depart, suite, pages } = await passage(false);
    const [page] = pages;
    const disque = disqueDechire(depart, suite, page);
    const somme = sommeInscrite(disque, page.moities[0]);
    const { journal, codes } = await reprendre(disque);
    const dit = journal.slice(-40).join("\n");
    assert.deepEqual(codes, { demarrer: "3" }, dit);
    // La bonne raison, sur LA page que ce passage a déchirée : même relation, même bloc, et la somme
    // que PostgreSQL attendait est celle que porte la moitié injectée.
    const refus = journal.map((l) => l.match(/invalid page in block (\d+) of relation (\S+)$/));
    const [, bloc, relation] = refus.find((trouve) => trouve !== null) ?? [];
    assert.deepEqual({ relation, bloc }, { relation: page.fichier, bloc: String(page.bloc) }, dit);
    const attendue = dit.match(
      /page verification failed, calculated checksum \d+ but expected (\d+)/,
    );
    assert.equal(attendue?.[1], String(somme), dit);
    bilan.push({
      coupure: `témoin, page déchirée : ${page.fichier} bloc ${page.bloc}, somme ${somme}`,
      refus: `${relation} bloc ${bloc}, somme attendue ${attendue[1]}`,
    });
  },
);

test(
  "TÉMOIN : à la dernière barrière, même full_page_writes=off laisse une base saine",
  options,
  async () => {
    const { depart, suite, barrieres } = await passage(false);
    const { rang, fin } = barrieres.at(-1);
    await exigerUneBaseIntacte(
      "témoin, dernière barrière",
      disqueApres(depart, suite, rang),
      acquitteesAvant(suite, fin),
    );
  },
);

// Le relevé du journal, sans machine : le VRAI fragment de shell, devant un `pg_waldump` factice. Un
// relevé tronqué ou un outil en échec doit être refusé, même s'il montre une image complète.
const enregistrement = (lsn, image) =>
  `rmgr: Heap len (rec/tot): 54/54, tx: 7, lsn: 0/${lsn}, prev 0/00000000, desc: LOCK , blkref #0: rel 1663/1/2 blk 0${image}`;
const [ANNONCE, MILIEU, DERNIER, SUIVANT] = [
  enregistrement("01B7A1B0", " FPW"),
  enregistrement("01B7A200", ""),
  enregistrement("01B7A300", " FPW"),
  enregistrement("01B7A400", ""),
];
for (const [cas, { lignes, erreur = "", code = 0 }, refus] of [
  ["entier, dernier enregistrement compris", { lignes: [ANNONCE, MILIEU, DERNIER] }, null],
  ["tronqué avant le dernier", { lignes: [ANNONCE, MILIEU] }, /relevé tronqué : dernier/],
  ["tronqué au début", { lignes: [MILIEU, DERNIER] }, /relevé tronqué : premier/],
  ["pg_waldump en échec", { lignes: [ANNONCE, MILIEU, DERNIER], code: 1 }, /a échoué : .*releve 1/],
  [
    "diagnostic sans échec",
    { lignes: [ANNONCE, MILIEU, DERNIER], erreur: "invalid record" },
    /a dit : invalid record/,
  ],
]) {
  test(`relevé du journal rejoué : ${cas}`, () => {
    const dossier = mkdtempSync(join(tmpdir(), "e3-releve-"));
    try {
      const chemin = (nom, contenu) => {
        writeFileSync(join(dossier, nom), contenu);
        return join(dossier, nom);
      };
      chemin("suivant", `${DERNIER}\n${SUIVANT}\n`);
      chemin("releve", `${lignes.join("\n")}\n`);
      // Seule la borne juste, le début de l'enregistrement SUIVANT, obtient le relevé.
      const factice = chemin(
        "waldump.sh",
        `case "$*" in
  *"-s 0/1B7A300 -n 2") cat ${dossier}/suivant ;;
  *"-s 0/1B7A1B0 -e 0/01B7A400") cat ${dossier}/releve; ${erreur === "" ? "" : `echo "${erreur}" >&2;`} exit ${code} ;;
  *) echo "arguments inattendus : $*" >&2; exit 9 ;;
esac
`,
      );
      const serveur = chemin(
        "serveur.log",
        "LOG:  redo starts at 0/1B7A1B0\nLOG:  redo done at 0/1B7A300 system usage: CPU\n",
      );
      const script = releveDuRejeu(
        { fichier: "base/1/2", bloc: 0 },
        { waldump: `sh ${factice}`, serveur, dossier },
      );
      const { stdout } = spawnSync("sh", ["-c", script], { encoding: "utf8" });
      const juger = () => rejeuVerifie(stdout.split("\n"));
      if (refus === null) assert.deepEqual(juger(), lignes, stdout);
      else assert.throws(juger, refus, stdout);
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });
}

/** Le coffre MEURT : ses fichiers sont copiés sans fermeture, et rouverts sous un autre nom. */
async function rouvrirApresLaMort(support, formatVersion) {
  const copie = createSyncAccessStore();
  for (const suffixe of ["", ".gen", ".temoin"]) {
    const handle = await copie.openHandle(`relu${suffixe}`);
    handle.write(support.snapshot(`coffre${suffixe}`), { at: 0 });
    handle.close();
  }
  return openOpfsVolume({
    name: "relu",
    cle: CLE_DE_TEST,
    formatVersion,
    openHandle: copie.openHandle,
  });
}

for (const formatVersion of [4, 5]) {
  test(
    `E3 : le backend du coffre (format ${formatVersion}) ne retient rien de la commande déchirée`,
    options,
    async () => {
      const { depart, suite, pages } = await passage(true);
      const { rang, position } = pages[0];
      const { offset, octets } = suite[rang];
      const avant = disqueApres(depart, suite, rang).slice(offset, offset + octets.byteLength);
      const support = createSyncAccessStore();
      const coffre = await openOpfsVolume({
        name: "coffre",
        size: octets.byteLength,
        cle: CLE_DE_TEST,
        formatVersion,
        openHandle: support.openHandle,
        faults: createFaultPlan([
          {
            kind: FAULT_KINDS.partialWrite,
            operation: "write",
            occurrence: 2,
            bytes: position + DEMI_PAGE,
          },
        ]),
      });
      try {
        await coffre.write(0, avant);
        await coffre.flush();
        await assert.rejects(coffre.write(0, octets), { code: STORAGE_ERROR_CODES.partialWrite });
        const relu = await rouvrirApresLaMort(support, formatVersion);
        try {
          const page = await relu.read(position, PAGE);
          assert.deepEqual(
            page,
            avant.subarray(position, position + PAGE),
            "la page d'AVANT, entière",
          );
        } finally {
          await relu.close();
        }
      } finally {
        await coffre.close().catch(() => {});
      }
    },
  );
}
