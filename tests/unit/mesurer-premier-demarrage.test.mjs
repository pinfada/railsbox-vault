import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as attendre } from "node:timers/promises";
import test from "node:test";

import {
  creerLien,
  creerRelais,
  decomposer,
  observerLeReseauDuCadre,
  ouvrirBanc,
  percentile,
  resumer,
} from "../../tools/mesurer-premier-demarrage.mjs";

test("le serveur applicatif du banc accepte la connexion interne IPv4 avec l'origine localhost", async () => {
  const banc = await ouvrirBanc();
  try {
    // Le nom d'origine reste celui du navigateur. La connexion interne emploie
    // une adresse écrite, indépendante de la résolution de ce nom.
    for (let essai = 0; essai < 20; essai += 1) {
      const reponse = await fetch("http://127.0.0.1:4394/document-applicatif.html", {
        headers: { Host: "localhost:4294" },
      }).catch(() => null);
      if (reponse?.ok) {
        assert.match(await reponse.text(), /document-applicatif\.mjs/);
        return;
      }
      await attendre(50);
    }
    assert.fail("le serveur applicatif ne répond pas sur la boucle locale IPv4");
  } finally {
    banc.fermer();
  }
});

test("le relevé attend une seconde sans demande en cours sur l'origine du cadre", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let maintenant = 0;
  t.mock.method(performance, "now", () => maintenant);
  const page = new EventEmitter();
  const attendreLeCalme = observerLeReseauDuCadre(page);
  const requete = { url: () => "http://localhost:4294/module.js" };
  const requeteCoquille = { url: () => "http://127.0.0.1:4293/index.html" };
  const avancer = async (ms) => {
    maintenant += ms;
    t.mock.timers.tick(ms);
  };

  page.emit("request", requete);
  page.emit("request", requeteCoquille);
  let calme = false;
  const attente = attendreLeCalme().then(() => {
    calme = true;
  });
  await avancer(2_000);
  assert.equal(calme, false);
  page.emit("requestfailed", requete);
  await avancer(999);
  assert.equal(calme, false);
  await avancer(101);
  await attente;
  assert.equal(calme, true);
});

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

test("six tours alternent les bras et font tourner les trois applications", async () => {
  const { ordreDesEssais } = await import("../../tools/sonde-chargement-rails/mesurer.mjs");
  const essais = ordreDesEssais();
  assert.equal(essais.length, 36);
  for (let rang = 0; rang < 6; rang++) {
    const groupe = essais.slice(rang * 6, (rang + 1) * 6);
    assert.deepEqual(
      groupe.filter(({ sonde }) => sonde).map(({ application }) => application),
      ["vierge", "reference", "home-hq"].map(
        (_, index, applications) => applications[(index + rang) % 3],
      ),
    );
    assert.deepEqual(
      groupe.map(({ sonde }) => sonde),
      Array.from({ length: 6 }, (_, index) => (index + rang) % 2 === 0),
    );
  }
});

const TRACE = [
  "lancement\t10.00",
  "ruby\t10100000",
  "bundler\t10300000",
  "debut-initialisation\t10800000",
  "initialisee\t11100000",
  "debut-ecoute\t11200000",
  "ecoute\t11210000",
  "versions\t3.3.12\t2.6.9",
  "socle\trails\t8.1.4.1",
  "socle\trailties\t8.1.4.1",
  "socle\tpuma\t8.1.3",
  "require\t\t10300000\t10400000\t/app/vendor/gems/puma-8.1.3/lib/puma.rb",
  "require\t\t10400000\t10800000\t/app/vendor/gems/locale-1.0/lib/locale.rb",
  "require\t1\t10500000\t10700000\t/app/vendor/gems/railties-8.1.4.1/lib/rails.rb",
  "require\t\t10900000\t11000000\t/app/vendor/gems/railties-8.1.4.1/lib/rails/application.rb",
  "sante\t12000000\t404",
].join("\n");

test("la lecture stricte soustrait le socle chargé sous une gemme propre ou pendant l'initialisation", async () => {
  const { attribuer, lireTrace, socleObserve } =
    await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const trace = lireTrace(TRACE);
  const attribution = attribuer(trace, socleObserve([trace]), 2010);
  assert.equal(attribution.ecartHorlogesMs, -10);
  assert.equal(attribution.statut, 404);
  assert.equal(attribution.jalons.gemmesDuSocle, 11_000_000);
  assert.equal(attribution.jalons.gemmesPropres, 10_800_000);
  assert.deepEqual(attribution.lectures.parComposant, {
    communMs: 710,
    propreMs: 1290,
    communApresPropre: true,
    communPourcent: 35.5,
    proprePourcent: 64.5,
  });
  assert.equal(attribution.lectures.stricte.communMs, 410);
  assert.throws(() => attribuer(trace, socleObserve([trace]), 5000), /écart des horloges/);
  assert.throws(() => lireTrace(TRACE.replace(/^ruby.*\n/m, "")), /jalon absent/);
});

test("la version de Rails ne retire son temps que dans la lecture stricte", async () => {
  const { attribuer, lireTrace, socleObserve } =
    await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const trace = lireTrace(TRACE);
  const autre = lireTrace(TRACE.replaceAll("8.1.4.1", "8.1.4.2"));
  const socle = socleObserve([trace, autre, trace]);
  assert.equal(socle.gemmes.get("railties").size, 2);
  const attribution = attribuer(trace, socle, 2000);
  assert.equal(attribution.lectures.parComposant.communMs, 710);
  assert.equal(attribution.lectures.stricte.communMs, 410);
});

test("le verdict au seuil tient compte du coût absolu et exige six paires", async () => {
  const { verdictSeuil } = await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const paire = {
    coutMs: -3000,
    attribution: { totalMs: 100_000, lectures: { stricte: { communPourcent: 88 } } },
  };
  const paires = Array(6).fill(paire);
  assert.equal(verdictSeuil(paires, "stricte", 85), "atteint");
  assert.equal(verdictSeuil(paires, "stricte", 90), "indéterminé");
  assert.equal(verdictSeuil(paires, "stricte", 95), "manqué");
  assert.equal(verdictSeuil(paires.slice(1), "stricte", 85), "indéterminé");
});

test("le socle de la vierge inclut ses gemmes exécutées et exclut les simples activations", async () => {
  const { attribuerSelonVierge, inventaireVierge, lireTrace } =
    await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const donnees = TRACE.replace(
    "require\t\t10900000\t11000000\t/app/vendor/gems/railties-8.1.4.1/lib/rails/application.rb",
    [
      "gemme\tpuma\t8.1.3\t/app/vendor/gems/puma-8.1.3",
      "gemme\trailties\t8.1.4.1\t/app/vendor/gems/railties-8.1.4.1",
      "gemme\tlocale\t1.0\t/app/vendor/gems/locale-1.0",
      "gemme\tsqlite3\t2.9\t/app/vendor/gems/sqlite3-2.9",
      "gemme\tactivee-seulement\t1.0\t/app/vendor/gems/activee-seulement-1.0",
      "fichier\t/app/vendor/gems/sqlite3-2.9/lib/sqlite3.rb",
      "eager-load\t\t10800000\t11100000\t/app/vendor/gems/railties-8.1.4.1/lib/rails/application.rb\t10",
      "load\t3\t10900000\t11000000\t/app/config/initializers/sqlite.rb\t10",
      "require\t4\t10925000\t10975000\t/app/vendor/gems/sqlite3-2.9/lib/sqlite3.rb\t10",
    ].join("\n"),
  );
  const application = lireTrace(donnees);
  const vierge = lireTrace(donnees.replace(/\ngemme\tlocale[^\n]+/, ""));
  const inventaire = inventaireVierge([vierge]);
  assert.equal(inventaire.get("sqlite3"), "2.9");
  assert.equal(inventaire.has("activee-seulement"), false);
  const resultat = attribuerSelonVierge(application, inventaire);
  assert.equal(resultat.communMs, 860);
  assert.equal(resultat.propreMs, 250);
  assert.equal(resultat.nonAttribueMs, 890);
  assert.deepEqual(resultat.eagerLoadMs, { application: 50, gemmes: 50, reste: 200 });
  assert.equal(resultat.communAvantPropre, true);
  assert.equal(resultat.communApresPropre, true);

  const versionDifferente = lireTrace(donnees.replaceAll("2.9", "2.8"));
  const autre = attribuerSelonVierge(versionDifferente, inventaire);
  assert.equal(autre.communMs, 810);
  assert.equal(autre.propreMs, 300);
  assert.equal(autre.nonAttribueMs, 890);
});

test("la différence couple les bras sans sonde du même tour et garde les rapports au-delà de 100 %", async () => {
  const { comparerSansSonde } = await import("../../tools/sonde-chargement-rails/mesurer.mjs");
  const essai = (tour, ms) => ({ tour, etapes: { chargementDeRailsMs: ms } });
  const comparaison = comparerSansSonde(
    [essai(2, 80_000), essai(1, 100_000), essai(5, 20_000)],
    [essai(1, 85_000), essai(2, 96_000)],
  );
  assert.deepEqual(comparaison.tours, [
    { tour: 2, rapportPourcent: 120, ecartMs: -16_000 },
    { tour: 1, rapportPourcent: 85, ecartMs: 15_000 },
  ]);
  assert.equal(comparaison.statistiques.seuil85, "indéterminé");
});

test("le temps non attribué empêche de déclarer le seuil manqué", async () => {
  const { verdictSeuil } = await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const paire = {
    coutMs: 1000,
    attribution: {
      totalMs: 100_000,
      lectures: { socleVierge: { communPourcent: 80, nonAttribuePourcent: 6 } },
    },
  };
  assert.equal(verdictSeuil(Array(6).fill(paire), "socleVierge", 85), "indéterminé");
  assert.equal(verdictSeuil(Array(6).fill(paire), "socleVierge", 90), "manqué");
});

test("un appel encore ouvert à l'écoute conserve son enfant sans lui attribuer le temps du lanceur", async () => {
  const { attribuerSelonVierge, inventaireVierge, lireTrace } =
    await import("../../tools/sonde-chargement-rails/attribuer.mjs");
  const trace = lireTrace(
    TRACE.replace(
      "require\t\t10300000",
      "gemme\tpuma\t8.1.3\t/app/vendor/gems/puma-8.1.3\n" +
        "appel-ouvert\t\t10300000\t11210000\t\t10\nrequire\t0\t10300000",
    ).replace("require\t1\t10500000", "require\t2\t10500000"),
  );
  const resultat = attribuerSelonVierge(trace, inventaireVierge([trace]));
  assert.equal(trace.appels[1].parent, 0);
  assert.ok(resultat.nonAttribueMs > 790);
  assert.ok(resultat.communMs >= 410);
});

test("la synthèse calcule séparément les trois durées numériques d'eager_load!", async () => {
  const { resumerPaires } = await import("../../tools/sonde-chargement-rails/mesurer.mjs");
  const paires = [3, 1, 2, 6, 5, 4].map((valeur) => ({
    coutMs: 0,
    attribution: {
      totalMs: 100,
      ecartHorlogesMs: 0,
      attenteSanteMs: 0,
      lectures: {
        socleVierge: {
          communPourcent: 95,
          eagerLoadMs: { application: valeur, gemmes: valeur * 2, reste: 10 - valeur },
        },
      },
    },
  }));
  const lecture = resumerPaires(paires, true).lectures.socleVierge;
  assert.deepEqual(lecture.eagerLoadMs, {
    application: { min: 1, mediane: 3.5, p95: 6, max: 6 },
    gemmes: { min: 2, mediane: 7, p95: 12, max: 12 },
    reste: { min: 4, mediane: 6.5, p95: 9, max: 9 },
  });
  assert.equal(lecture.seuil90, "atteint");
});
