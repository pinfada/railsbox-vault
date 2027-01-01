// CLIQUET de la scission des jobs lourds de `ci.yml` (#328).
//
// « Campagnes de mutation » et « Vérifications du produit » ont été annulés à leur plafond sur
// `main` (run 45778067983). La réponse est de SCINDER, jamais de relever un plafond : ce cliquet
// garde que (1) chaque lot de mutation est une ligne de la matrice, (2) le job qui porte le nom
// requis par la protection de branche n'est vert que si TOUS les lots le sont, (3) « Qualité et
// tests » exige chaque job de produit, (4) aucun `timeout-minutes` ne dépasse son plafond d'avant,
// (5) `npm run check` rejoue la même union de commandes que les deux moitiés.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { LOTS } from "../../tools/rejouer-les-campagnes.mjs";

const ci = (
  await readFile(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8")
).replaceAll("\r\n", "\n");
const paquet = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));

const bloc = (id) =>
  ci.match(new RegExp(`^ {2}${id}:\\n(?<b>[\\s\\S]*?)(?=^ {2}[\\w-]+:|(?![\\s\\S]))`, "mu"))?.groups
    .b;
const executer = (bloc, resultats) => {
  const script = bloc.match(/run: node (?<outil>tools\/strategie\/verdict-ci\.mjs) (?<nom>\w+)/u);
  assert.ok(script, "La commande de verdict doit être exécutée.");
  return spawnSync(process.execPath, [script.groups.outil, script.groups.nom], {
    env: {
      ...process.env,
      GITHUB_STEP_SUMMARY: "",
      VAULT_RESULTATS_CI: JSON.stringify({
        plan: { result: "success", outputs: { texte_seul: "false" } },
        texte: { result: "skipped" },
        ...resultats,
      }),
    },
    encoding: "utf8",
    timeout: 10_000,
  });
};

/** Plafonds d'AVANT #328 : on peut les abaisser, jamais les relever. */
const PLAFONDS_AVANT = {
  couverture: 10,
  qualite: 2,
  "check-navigateur": 36,
  "check-parcours": 36,
  "mutations-lot": 15,
  mutations: 15,
};

test("la matrice des lots de mutation est exactement la liste des lots du lanceur", () => {
  const lots = bloc("mutations-lot");
  assert.ok(lots, "le job matriciel `mutations-lot` doit exister");
  const matrice = lots.match(/^ {8}lot: \[(?<l>[\d, ]+)\]$/mu)?.groups.l;
  assert.ok(matrice, "la matrice déclare `lot: [1, 2, …]`");
  assert.deepEqual(
    matrice.split(",").map(Number),
    LOTS.map((_, i) => i + 1),
  );
  assert.match(lots, /^ {6}fail-fast: false$/mu);
  assert.match(lots, /npm run check:mutations -- --lot=\$\{\{ matrix\.lot \}\}/u);
});

test("le job requis « Campagnes de mutation » reste un seul statut, vert si et seulement si tous les lots le sont", () => {
  const final = bloc("mutations");
  assert.ok(final);
  assert.match(final, /^ {4}name: Campagnes de mutation$/mu);
  assert.match(final, /^ {4}needs: \[plan, texte, mutations-lot\]$/mu);
  assert.match(final, /^ {4}if: \$\{\{ always\(\) \}\}$/mu);
  assert.match(final, /VAULT_RESULTATS_CI: \$\{\{ toJSON\(needs\) \}\}/u);
  assert.equal((ci.match(/^ {4}name: Campagnes de mutation$/gmu) ?? []).length, 1);
  assert.equal(executer(final, { "mutations-lot": { result: "success" } }).status, 0);
  for (const etat of ["failure", "cancelled", "skipped", ""]) {
    const r = executer(final, { "mutations-lot": { result: etat } });
    assert.equal(r.status, 1, `état ${etat}`);
    assert.match(r.stderr, /mutations-lot/u);
  }
  assert.equal(executer(final, {}).status, 1, "lot absent");
});

test("les rapports des lots sont fusionnés en un seul artefact", () => {
  const final = bloc("mutations");
  assert.match(final, /uses: actions\/upload-artifact\/merge@[0-9a-f]{40}/u);
  assert.match(final, /pattern: campagnes-de-mutation-lot-\*/u);
  assert.match(final, /name: campagnes-de-mutation$/mu);
});

test("une relance partielle conserve les attestations des lots réussis (#566)", () => {
  const final = bloc("mutations");
  const etapeFusion = final.match(
    /- name: Table des campagnes[\s\S]*?uses: actions\/upload-artifact\/merge@[0-9a-f]{40}[\s\S]*?retention-days: \d+/u,
  )?.[0];
  assert.ok(etapeFusion, "l'étape de fusion `Table des campagnes` doit exister");
  assert.doesNotMatch(
    etapeFusion,
    /^\s*if:.*\b(?:always|failure)\s*\(/mu,
    "la fusion avec delete-merged ne doit pas tourner après un échec, sinon les artefacts des lots réussis sont supprimés avant une relance partielle",
  );

  const lots = bloc("mutations-lot");
  const etapeDepot = lots.match(
    /- name: Table du lot[\s\S]*?uses: actions\/upload-artifact@[0-9a-f]{40}[\s\S]*?retention-days: \d+/u,
  )?.[0];
  assert.ok(etapeDepot, "l'étape de dépôt `Table du lot` doit exister");
  assert.match(
    etapeDepot,
    /^\s*overwrite:\s*true$/mu,
    "un lot relancé doit pouvoir remplacer son artefact d'échec précédent",
  );
});

test("« Qualité et tests » exige chacun des deux jobs de produit, en plus de la couverture, des courses entre onglets et des audits", () => {
  const gate = bloc("qualite");
  const attendus = ["check-navigateur", "check-parcours", "couverture", "courses", "audits"];
  assert.match(gate, /^ {4}name: Qualité et tests$/mu);
  assert.match(gate, new RegExp(`^ {4}needs: \\[plan, texte, ${attendus.join(", ")}\\]$`, "mu"));
  const tous = Object.fromEntries(attendus.map((n) => [n, { result: "success" }]));
  assert.equal(executer(gate, tous).status, 0);
  for (const nom of attendus) {
    for (const etat of ["failure", "cancelled", "skipped"]) {
      const r = executer(gate, { ...tous, [nom]: { result: etat } });
      assert.equal(r.status, 1, `${nom} ${etat}`);
    }
    const sans = { ...tous };
    delete sans[nom];
    assert.equal(executer(gate, sans).status, 1, `${nom} absent`);
  }
});

test("aucun plafond n'est relevé, et chaque job en porte un", () => {
  for (const [id, avant] of Object.entries(PLAFONDS_AVANT)) {
    const b = bloc(id);
    assert.ok(b, `le job ${id} doit exister`);
    const plafond = /^ {4}timeout-minutes: (\d+)$/mu.exec(b);
    assert.ok(plafond, `${id} : pas de timeout-minutes`);
    assert.ok(Number(plafond[1]) <= avant, `${id} : ${plafond[1]} > ${avant}`);
  }
  assert.doesNotMatch(ci, /^ {2}check:\n/mu, "l'ancien job unique `check` ne doit pas subsister");
});

test("`npm run check` rejoue exactement l'union des deux moitiés, sans rien perdre", () => {
  const etapes = (script) => paquet.scripts[script].split(" && ").map((s) => s.trim());
  const decomposer = (script) =>
    etapes(script).flatMap((e) => {
      const m = /^npm run (check:[\w-]+)$/u.exec(e);
      return m ? decomposer(m[1]) : [e];
    });
  assert.deepEqual(decomposer("check"), [
    "npm run lint",
    "npm run format:check",
    "npm run test:unit",
    "npm run test:browser",
    "npm run test:apparence",
    "npm run test:compat",
    "npm run test:fins-d-onglet",
    "npm run publier:check",
  ]);
  for (const nom of ["check:statique", "check:navigateur", "check:parcours"]) {
    assert.ok(paquet.scripts[nom], nom);
  }
  const navigateur = bloc("check-navigateur");
  const tranches = navigateur
    .match(/^ {8}shard: \[(?<l>[\d, ]+)\]$/mu)
    ?.groups.l.split(",")
    .map(Number);
  assert.deepEqual(tranches, [1, 2], "la matrice des tranches Playwright");
  assert.match(navigateur, /npm run test:browser -- --shard=\$\{\{ matrix\.shard \}\}\/2/u);
  const parcours = bloc("check-parcours");
  assert.match(parcours, /npm run check:statique/u);
  assert.match(parcours, /npm run check:parcours/u);
});

test("chaque lot et chaque tranche dépose une attestation exigée, et les jobs agrégés les vérifient (#328)", () => {
  const lots = bloc("mutations-lot");
  assert.match(lots, /tools\/attestations-ci\.mjs/u);
  const depot = lots.match(/name: campagnes-de-mutation-lot-[\s\S]*?retention-days/u)?.[0];
  assert.match(depot, /if-no-files-found: error/u);

  const final = bloc("mutations");
  assert.match(final, /uses: actions\/download-artifact@[0-9a-f]{40}/u);
  assert.match(final, /node tools\/attestations-ci\.mjs verifier mutations /u);
  assert.ok(
    final.indexOf("attestations-ci.mjs verifier") < final.indexOf("upload-artifact/merge"),
    "la vérification précède la fusion",
  );

  const navigateur = bloc("check-navigateur");
  assert.match(navigateur, /tools\/attestations-ci\.mjs attester navigateur /u);
  const depotNav = navigateur.match(/name: attestation-navigateur-[\s\S]*?retention-days/u)?.[0];
  assert.match(depotNav, /if-no-files-found: error/u);

  const gate = bloc("qualite");
  assert.match(gate, /uses: actions\/download-artifact@[0-9a-f]{40}/u);
  assert.match(gate, /node tools\/attestations-ci\.mjs verifier navigateur /u);
});

test("chaque lot d'hébergement installe Ruby et Rails et exige les épreuves Rails", () => {
  const lots = bloc("mutations-lot");
  const numeros = LOTS.flatMap((lot, i) =>
    lot.some((entree) => entree.split("@")[0] === "environnement-hebergeur") ? [i + 1] : [],
  );
  assert.ok(numeros.length > 1, "la campagne d'hébergement doit être répartie");
  const condition = numeros.map((n) => `matrix.lot == ${n}`).join(" || ");
  for (const nom of [
    "Ruby pour les épreuves d'hébergement",
    "Gemmes pour les épreuves d'hébergement",
    "Épreuves d'hébergement avec Rails",
  ]) {
    const etape = lots.split(`- name: ${nom}\n`)[1]?.split("\n      - name:")[0];
    assert.ok(etape, nom);
    assert.ok(etape.includes(`if: ${condition}`), nom);
  }
  assert.ok(lots.includes(`VAULT_EXIGER_RAILS: \${{ (${condition}) && '1' || '0' }}`));
});
