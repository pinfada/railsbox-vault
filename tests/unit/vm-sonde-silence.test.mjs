// Le démarrage n'échoue que si le guest se TAIT, ou au plafond absolu (#351, ADR 0055).
//
// L'essai réel du 28/11 (upkeep, PostgreSQL) : sous Chrome, Puma écrivait son PID vers 210 s et Rails
// aurait écouté vers 400 s. Le délai FIXE de 300 s, compté depuis le démarrage de la VM, déclarait en
// échec une application qui avançait. Les deux épreuves jouent la sonde sur une horloge simulée et
// les délais de PRODUIT, pas des valeurs d'épreuve.

import assert from "node:assert/strict";
import test from "node:test";

import { DELAI_BOOT_MS } from "../../src/coquille/application-de-reference.mjs";
import { attendreQueRailsReponde } from "../../src/vm/sonde-de-demarrage.mjs";

const INJOIGNABLE = () =>
  Promise.reject(new Error("le pont a refusé la requête : application-injoignable (code 7)"));

/** Une horloge simulée : chaque pause avance le temps, et peut faire parler le guest. */
function horloge() {
  const etat = { instant: 0, lignes: ["[init] lancement de l'application"], derniere: 0 };
  return {
    etat,
    maintenant: () => etat.instant,
    lignes: () => etat.lignes,
    derniereActivite: () => etat.derniere,
    parler(texte) {
      etat.lignes = [...etat.lignes, texte];
      etat.derniere = etat.instant;
    },
  };
}

test("un guest qui PROGRESSE lentement au-delà de 300 s n'est pas déclaré en échec", async () => {
  const h = horloge();
  const PRET_A_MS = 420_000;
  const requete = () =>
    h.etat.instant >= PRET_A_MS
      ? Promise.resolve({ statut: 404, corps: new Uint8Array() })
      : INJOIGNABLE();
  const rendu = await attendreQueRailsReponde({
    requete,
    totalTimeoutMs: DELAI_BOOT_MS,
    intervalMs: 5_000,
    maintenant: h.maintenant,
    lignes: h.lignes,
    derniereActivite: h.derniereActivite,
    pause: async (ms) => {
      h.etat.instant += ms;
      // Le guest dit quelque chose toutes les 60 s : il avance, lentement.
      if (h.etat.instant % 60_000 === 0) h.parler(`* encore en chargement ${h.etat.instant}`);
    },
  });
  assert.equal(rendu.statut, 404);
  assert.ok(rendu.durationMs >= PRET_A_MS);
});

test("un guest MUET échoue après la fenêtre de silence, sans attendre le plafond", async () => {
  const h = horloge();
  await assert.rejects(
    attendreQueRailsReponde({
      requete: INJOIGNABLE,
      totalTimeoutMs: DELAI_BOOT_MS,
      intervalMs: 5_000,
      maintenant: h.maintenant,
      lignes: h.lignes,
      derniereActivite: h.derniereActivite,
      pause: async (ms) => {
        h.etat.instant += ms;
      },
    }),
    (erreur) => {
      assert.match(erreur.causeEnClair, /ne donne plus signe de vie/);
      return true;
    },
  );
  assert.ok(h.etat.instant < 300_000, `échec à ${h.etat.instant} ms`);
  assert.ok(h.etat.instant >= 100_000, `trop tôt : ${h.etat.instant} ms`);
});

test("un guest qui BOUCLE en écrivant échoue au plafond absolu", async () => {
  const h = horloge();
  await assert.rejects(
    attendreQueRailsReponde({
      requete: INJOIGNABLE,
      totalTimeoutMs: DELAI_BOOT_MS,
      intervalMs: 5_000,
      maintenant: h.maintenant,
      lignes: h.lignes,
      derniereActivite: h.derniereActivite,
      pause: async (ms) => {
        h.etat.instant += ms;
        h.parler("boucle");
      },
    }),
    (erreur) => {
      assert.match(erreur.causeEnClair, /n'a pas répondu en/);
      return true;
    },
  );
  assert.ok(h.etat.instant >= DELAI_BOOT_MS);
  assert.ok(h.etat.instant < DELAI_BOOT_MS + 10_000);
});
