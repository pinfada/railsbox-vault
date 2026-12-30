import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

import {
  creerLien,
  creerRelais,
  decomposer,
  percentile,
  resumer,
} from "../../tools/mesurer-premier-demarrage.mjs";

const JALONS = {
  initEmulateurMs: 100,
  premierOctetSerieMs: 3_000,
  noyauVersMontageMs: 15_000,
  montageVersLancementMs: 500,
  lancementVersPontMs: -200,
  pontVersSanteMs: 60_200,
  invariantMs: 1_000,
};

test("p50 et p95 au plus proche rang : sur dix essais, la cinquième valeur et le maximum", () => {
  const dix = [10, 2, 9, 1, 8, 3, 7, 4, 6, 5];
  assert.equal(percentile(dix, 50), 5);
  assert.equal(percentile(dix, 95), 10);
  assert.throws(() => percentile([], 50));
});

test("les étapes somment au total, et la première est déduite", () => {
  const etapes = decomposer({ totalMs: 120_000, demarreeMs: 118_000, jalons: JALONS });
  assert.deepEqual(etapes, {
    telechargementEtPreparationMs: 38_400,
    noyauEtInitramfsMs: 18_100,
    montageMs: 500,
    chargementDeRailsMs: 60_000,
    premiereReponseMs: 3_000,
  });
  assert.equal(
    Object.values(etapes).reduce((a, b) => a + b, 0),
    120_000,
  );
});

test("un jalon absent ou des jalons plus longs que le total refusent l'essai", () => {
  const manque = { ...JALONS, pontVersSanteMs: null };
  assert.throws(
    () => decomposer({ totalMs: 120_000, demarreeMs: 118_000, jalons: manque }),
    /jalon absent : pontVersSanteMs/,
  );
  assert.throws(
    () => decomposer({ totalMs: 50_000, demarreeMs: 49_000, jalons: JALONS }),
    /dépassent le total/,
  );
});

test("un essai en échec est compté et ne pèse pas dans les percentiles", () => {
  const essai = {
    totalMs: 120_000,
    depuisCreerMonCoffreMs: 130_000,
    etapes: decomposer({ totalMs: 120_000, demarreeMs: 118_000, jalons: JALONS }),
  };
  const resume = resumer([essai, { echec: "démarrage refusé" }]);
  assert.equal(resume.reussis, 1);
  assert.equal(resume.echoues, 1);
  assert.equal(resume.totalMs.p95, 120_000);
  assert.equal(resume.depuisCreerMonCoffreMs.p50, 130_000);
});

test("le lien tient son débit même quand les réveils sont en retard, et sépare avant et après", () => {
  let t = 1_000;
  const lien = creerLien(8_000_000, () => t); // un octet par microseconde
  for (let i = 0; i < 100; i += 1) t += lien.reserver(10_000) + 3; // chaque réveil a 3 ms de retard
  // 1 000 000 octets à 1 000 octets/ms : 1 000 ms, plus au pire le dernier retard.
  assert.ok(t - 1_000 <= 1_003 + 1, `durée ${t - 1_000}`);
  const releve = lien.releve(1_500, 5_000);
  assert.ok(Math.abs(releve.octetsAvantLeClic - 500_000) <= 1_000);
  assert.ok(Math.abs(releve.octetsApresLeClic - 500_000) <= 1_000);
  assert.ok(Math.abs(releve.lienOccupeApresLeClicMs - 500) <= 1);
});

test("le relais rend les octets et les en-têtes intacts, et pas plus vite que le débit", async () => {
  const corps = Buffer.alloc(1_250_000, 7); // 100 ms à 100 Mbit/s
  const amont = createServer((requete, reponse) => {
    reponse.writeHead(200, { "x-hote-recu": requete.headers.host });
    reponse.end(corps);
  }).listen(0, "127.0.0.1");
  await once(amont, "listening");
  const relais = creerRelais({
    amont: `http://127.0.0.1:${amont.address().port}`,
    lien: creerLien(100_000_000),
  }).listen(0, "127.0.0.1");
  await once(relais, "listening");
  try {
    const adresse = `127.0.0.1:${relais.address().port}`;
    const debut = performance.now();
    const reponse = await fetch(`http://${adresse}/x`);
    const recu = Buffer.from(await reponse.arrayBuffer());
    const duree = performance.now() - debut;
    assert.ok(recu.equals(corps));
    assert.equal(reponse.headers.get("x-hote-recu"), adresse);
    assert.ok(duree >= 75, `trop rapide : ${duree} ms`);
  } finally {
    for (const s of [relais, amont]) {
      s.closeAllConnections();
      s.close();
    }
  }
});
