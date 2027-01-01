// CLIQUET de la répartition des campagnes de mutation en lots parallèles (#328).
//
// Le job requis « Campagnes de mutation » a été annulé à son plafond de 15 min sur `main` : la
// séquence complète (16 campagnes, 859 s mesurées sur la PR #323) ne laisse plus de marge. La
// campagne est donc découpée en LOTS joués en parallèle. Ce cliquet garde ce qui rend le découpage
// honnête : chaque mutant est rejoué EXACTEMENT UNE FOIS par l'ensemble des lots, rien n'est oublié,
// et `npm run check:mutations` sans argument joue encore tout.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import test from "node:test";

import { CAMPAGNES, LOTS, selectionner } from "../../tools/rejouer-les-campagnes.mjs";
import { MUTATIONS as MUTATIONS_HEBERGEUR } from "../../tools/muter-gardes-environnement-hebergeur.mjs";
import { filtrerParTranche } from "../../tools/moteur-de-mutation.mjs";

const analyser = (entree) => {
  const [nom, tranche] = entree.split("@");
  if (!tranche) return { nom, i: 1, n: 1 };
  const [i, n] = tranche.split("/").map(Number);
  return { nom, i, n };
};

test("chaque campagne et chaque tranche de campagne est jouée exactement une fois par les lots", () => {
  const vues = new Map();
  for (const lot of LOTS) {
    for (const entree of lot) {
      const { nom, i, n } = analyser(entree);
      const tranches = vues.get(nom) ?? { n, i: [] };
      assert.equal(tranches.n, n, `${nom} : tous les morceaux doivent annoncer le même n`);
      tranches.i.push(i);
      vues.set(nom, tranches);
    }
  }
  assert.deepEqual(
    [...vues.keys()].sort(),
    CAMPAGNES.map(({ nom }) => nom).sort(),
    "chaque campagne de CAMPAGNES figure dans un lot, et aucun lot ne nomme une campagne inconnue",
  );
  for (const [nom, { n, i }] of vues) {
    assert.deepEqual(
      i.sort((a, b) => a - b),
      Array.from({ length: n }, (_, k) => k + 1),
      `${nom} : les tranches 1..${n} doivent apparaître chacune une fois, sans trou ni doublon`,
    );
  }
});

test("aucun script de campagne du dépôt n'est oublié par CAMPAGNES", () => {
  const scripts = readdirSync(new URL("../../tools/", import.meta.url))
    .filter((f) => /^muter-gardes-.*\.mjs$/u.test(f))
    .map((f) => `tools/${f}`)
    .sort();
  assert.deepEqual(CAMPAGNES.map(({ script }) => script).sort(), scripts);
});

test("la tranche i/n garde les mutants d'indice ≡ i-1 mod n, et les n tranches partitionnent la table", () => {
  const table = Array.from({ length: 23 }, (_, k) => ({ nom: `m${k}` }));
  for (const n of [1, 2, 3, 4, 7]) {
    const morceaux = Array.from({ length: n }, (_, k) => filtrerParTranche(table, `${k + 1}/${n}`));
    assert.deepEqual(
      morceaux
        .flat()
        .map(({ nom }) => nom)
        .sort(),
      table.map(({ nom }) => nom).sort(),
    );
    assert.equal(new Set(morceaux.flat()).size, table.length);
  }
  assert.deepEqual(filtrerParTranche(table, undefined), table);
});

test("une tranche mal formée est refusée au lieu de jouer une table vide", () => {
  for (const mauvaise of ["0/3", "4/3", "1/0", "a/b", "2", "1/2/3", "-1/2", "1.5/2"]) {
    assert.throws(() => filtrerParTranche([{ nom: "x" }], mauvaise), /invalide/u, mauvaise);
  }
});

test("sans argument, tout est joué ; un lot ou une liste ne joue que sa sélection ; l'inconnu est refusé", () => {
  assert.deepEqual(
    selectionner({}).map(({ nom }) => nom),
    CAMPAGNES.map(({ nom }) => nom),
  );
  assert.ok(selectionner({}).every(({ tranche }) => tranche === undefined));
  const lot1 = selectionner({ lot: 1 });
  assert.deepEqual(
    lot1.map(({ nom, tranche }) => (tranche ? `${nom}@${tranche}` : nom)),
    LOTS[0],
  );
  assert.deepEqual(
    selectionner({ campagnes: "magasin,reserve" }).map(({ nom }) => nom),
    ["magasin", "reserve"],
  );
  assert.throws(() => selectionner({ lot: LOTS.length + 1 }), /lot/u);
  assert.throws(() => selectionner({ lot: 0 }), /lot/u);
  assert.throws(() => selectionner({ campagnes: "inconnue" }), /inconnue/u);
  assert.throws(
    () => selectionner({ lot: 1, campagnes: "magasin" }),
    /lot.*campagnes|campagnes.*lot/u,
  );
});

test("une sélection vide est refusée, au lieu de rendre 0/0 avec le code 0 (#328, relecture 2)", () => {
  for (const vide of ["", ",", ",,", " , "]) {
    assert.throws(() => selectionner({ campagnes: vide }), /vide|aucune/u, JSON.stringify(vide));
  }
  const resultat = spawnSync(
    process.execPath,
    ["tools/rejouer-les-campagnes.mjs", "--campagnes=,,"],
    {
      cwd: new URL("../..", import.meta.url),
      encoding: "utf8",
      timeout: 20_000,
    },
  );
  assert.notEqual(resultat.status, 0, resultat.stdout);
});

test("une tranche valide mais vide, ou une table vide, est refusée par le moteur", () => {
  assert.throws(() => filtrerParTranche([{ nom: "x" }, { nom: "y" }], "3/4"), /vide/u);
  assert.throws(() => filtrerParTranche([], undefined), /vide/u);
  assert.throws(() => filtrerParTranche([], "1/2"), /vide/u);
});

test("les tranches d'hébergement répartissent tous les mutants, y compris les épreuves Rails", () => {
  const tranchesParLot = LOTS.flatMap((lot, index) =>
    lot
      .filter((entree) => entree.startsWith("environnement-hebergeur@"))
      .map((entree) => ({
        lot: index + 1,
        entree,
      })),
  );
  assert.deepEqual(tranchesParLot, [
    { lot: 3, entree: "environnement-hebergeur@1/5" },
    { lot: 3, entree: "environnement-hebergeur@2/5" },
    { lot: 6, entree: "environnement-hebergeur@3/5" },
    { lot: 6, entree: "environnement-hebergeur@4/5" },
    { lot: 6, entree: "environnement-hebergeur@5/5" },
  ]);
  const entrees = tranchesParLot.map(({ entree }) => entree);
  const morceaux = entrees.map((e) => filtrerParTranche(MUTATIONS_HEBERGEUR, e.split("@")[1]));
  assert.equal(morceaux.flat().length, MUTATIONS_HEBERGEUR.length);
  assert.equal(new Set(morceaux.flat()).size, MUTATIONS_HEBERGEUR.length);
  assert.ok(
    morceaux.every((m) =>
      m.some(({ epreuves }) =>
        epreuves.some((e) => e.endsWith("environnement-hebergeur-rails.test.mjs")),
      ),
    ),
  );
});
