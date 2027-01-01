#!/usr/bin/env node
// Rejoue les épreuves de l'exploration #571.
//   node tools/spike-coquille-authentifiee/rejouer.mjs [--moteurs=chromium,firefox,webkit] [--epreuves=A*,G1] [--paralleles=3] [--sortie=f.json]

import { writeFileSync } from "node:fs";
import os from "node:os";

import { Epreuve, PORT } from "./banc.mjs";

const option = (nom, defaut) =>
  process.argv.find((a) => a.startsWith(`--${nom}=`))?.slice(nom.length + 3) ?? defaut;
const moteurs = option("moteurs", "chromium").split(",");
const filtres = option("epreuves", "*").split(",");
const sortie = option("sortie", null);
const paralleles = Number(option("paralleles", "3"));

const correspond = (id) =>
  filtres.some((f) => (f.endsWith("*") ? id.startsWith(f.slice(0, -1)) : f === id));
const groupes = ["attaques", "gardes", "coffre", "journal", "horloge", "produit"];
const epreuves = [];
for (const groupe of groupes) epreuves.push(...(await import(`./epreuves/${groupe}.mjs`)).epreuves);

async function jouer(epreuve, moteur, port) {
  const t = new Epreuve(moteur, port);
  const debut = Date.now();
  let erreur = null;
  const delaiMs = epreuve.delaiMs ?? 45_000;
  let minuterie;
  try {
    await Promise.race([
      epreuve.jouer(t),
      new Promise((_, rejeter) => {
        minuterie = setTimeout(() => rejeter(new Error(`délai de ${delaiMs} ms`)), delaiMs);
      }),
    ]);
  } catch (e) {
    erreur = String(e?.stack ?? e)
      .split("\n")
      .slice(0, 4)
      .join(" | ");
  } finally {
    clearTimeout(minuterie);
    await t.nettoyer();
  }
  const ok = erreur === null && t.constats.length > 0 && t.constats.every((c) => c.ok);
  return {
    id: epreuve.id,
    titre: epreuve.titre,
    moteur,
    version: t.version,
    ok,
    ms: Date.now() - debut,
    erreur,
    constats: t.constats,
    mesures: t.mesures,
  };
}

/** Plusieurs épreuves à la fois : chacune a son port, donc son origine et son hébergeur. */
const file = moteurs.flatMap((moteur) =>
  epreuves
    // Une épreuve LONGUE ne se joue que si on la nomme.
    .filter((e) => correspond(e.id) && (!e.longue || filtres.includes(e.id)))
    .filter((e) => !e.moteurs || e.moteurs.includes(moteur))
    .map((epreuve) => ({ epreuve, moteur })),
);
const resultats = [];
let rang = 0;
async function ouvrier() {
  while (rang < file.length) {
    const place = rang++;
    const { epreuve, moteur } = file[place];
    const r = await jouer(epreuve, moteur, PORT + place);
    resultats[place] = r;
    console.log(`${r.ok ? "OK   " : "ÉCHEC"} ${r.id.padEnd(4)} ${moteur.padEnd(8)} ${r.titre}`);
    for (const c of r.constats) console.log(`        ${c.ok ? "✓" : "✗"} ${c.message}`);
    if (Object.keys(r.mesures).length > 0) console.log(`        ${JSON.stringify(r.mesures)}`);
    if (r.erreur) console.log(`        ! ${r.erreur}`);
  }
}
await Promise.all(Array.from({ length: paralleles }, ouvrier));
const ok = resultats.filter((r) => r.ok).length;
console.log(`\n${ok}/${resultats.length} épreuves conformes au constat écrit`);
if (sortie !== null) {
  const machine = { plateforme: `${os.platform()} ${os.arch()}`, node: process.version };
  const rapport = {
    contrat: "spike-coquille-571/1",
    date: new Date().toISOString(),
    machine,
    resultats,
  };
  writeFileSync(sortie, JSON.stringify(rapport, null, 2) + "\n");
}
process.exit(ok === resultats.length ? 0 : 1);
