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
//  - À LA BARRIÈRE : tout ce qui suit la dernière barrière est perdu. C'est ce qu'un COFFRE retient :
//    ses écritures vont dans une génération, validée d'un bloc par la barrière (ADR 0014). Le vrai
//    backend le montre ici sur la commande même que le banc déchire.
//
// Le TÉMOIN joue les deux sous `full_page_writes=off`. Déchirée, la page est abîmée et PostgreSQL
// refuse de partir ; à la barrière, la base est saine. C'est donc bien la déchirure qui abîme, et
// `full_page_writes` qui la répare.
//
// ## Ce qu'elle ne prouve pas
//
// Le checkpoint est demandé par `CHECKPOINT`, pas par `checkpoint_timeout` ni `max_wal_size`. L'OPFS
// d'un navigateur n'est pas exercé : le backend tourne sur le double calibré du dépôt.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  SCRIPT_DE_REPRISE,
  acquitteesAvant,
  bornesDuCheckpoint,
  derniereBarriere,
  disqueApres,
  disqueDechire,
  jouerDansLeGuest,
  pagesDechirables,
  pagesSepareesParUneBarriere,
  scriptDuCheckpoint,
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
  const pages = pagesDechirables(depart, suite, bornes);
  assert.ok(pages.length > 0, "le checkpoint ne réécrit aucune page de notes : rien à déchirer");
  const barriere = derniereBarriere(suite, bornes.fin);
  assert.ok(
    pages.some(({ rang }) => bornes.debut < rang && rang < barriere),
    "aucune barrière du checkpoint ne suit l'écriture d'une page de notes",
  );
  const { barrieres, pages: pagesEcrites, separees } = pagesSepareesParUneBarriere(suite, bornes);
  bilan.push({
    pleinesPages,
    bornes,
    pagesDeNotesDechirables: pages.length,
    pagesEcrites,
    barrieres,
    pagesSepareesParUneBarriere: separees.length,
    acquitteesPendantLeCheckpoint:
      acquitteesAvant(suite, bornes.fin).length - acquitteesAvant(suite, bornes.debut).length,
  });
  return { depart, suite, bornes, pages, barriere };
}

/** Reboote `disque` à froid sous le lanceur LIVRÉ, et relève ce que PostgreSQL et ses outils disent. */
async function reprendre(disque) {
  const { journal } = await jouerDansLeGuest({
    manifeste,
    donnees: disque,
    script: SCRIPT_DE_REPRISE,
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

/** La base est repartie, saine, avec toutes les notes acquittées. */
async function exigerUneBaseIntacte(nom, disque, acquittees) {
  const { journal, relues, codes } = await reprendre(disque);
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
  bilan.push({ coupure: nom, acquittees: acquittees.length, relues: relues.size });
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
      await exigerUneBaseIntacte(
        `livrée, ${laquelle} page déchirée`,
        disqueDechire(depart, suite, page),
        acquitteesAvant(suite, page.rang),
      );
    },
  );
}

test(
  "E3 : à la dernière barrière du checkpoint, ce qu'un coffre retient est intact",
  options,
  async () => {
    const { depart, suite, bornes, barriere } = await passage(true);
    await exigerUneBaseIntacte(
      "livrée, à la barrière",
      disqueApres(depart, suite, barriere),
      // Toutes celles d'avant la COUPURE, et non d'avant la barrière : un accusé suppose sa barrière.
      acquitteesAvant(suite, bornes.fin),
    );
  },
);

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
    const { journal, codes } = await reprendre(disqueDechire(depart, suite, pages[0]));
    const dit = journal.slice(-40).join("\n");
    assert.deepEqual(codes, { demarrer: "3" }, dit);
    const table = suite
      .find(({ genre, texte }) => genre === "ligne" && texte.startsWith("@@table "))
      .texte.slice("@@table ".length);
    // La bonne raison : la somme de contrôle d'une page de la table des notes, pas un autre refus.
    assert.match(dit, /page verification failed/);
    assert.match(dit, new RegExp(`invalid page in block \\d+ of relation ${table}$`, "m"));
    bilan.push({
      coupure: "témoin, page déchirée",
      refus: journal.find((ligne) => /invalid page/.test(ligne)),
    });
  },
);

test(
  "TÉMOIN : à la barrière, même full_page_writes=off laisse une base saine",
  options,
  async () => {
    const { depart, suite, bornes, barriere } = await passage(false);
    await exigerUneBaseIntacte(
      "témoin, à la barrière",
      disqueApres(depart, suite, barriere),
      acquitteesAvant(suite, bornes.fin),
    );
  },
);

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
