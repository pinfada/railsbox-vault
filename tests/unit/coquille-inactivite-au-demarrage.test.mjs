/**
 * Le délai d'inactivité est SUSPENDU pendant un démarrage (#356).
 *
 * Le constat, relevé sous Chrome le 28/11 : la coquille demande d'attendre « sans rien toucher »
 * jusqu'à quinze minutes, et le délai d'inactivité tombait à dix. Refusé pour cause d'ordre, il
 * restait DÛ (ADR 0032, décision 5) et se jouait à la conclusion du boot : le coffre se verrouillait,
 * la coquille rechargeait, et le démarrage était perdu.
 *
 * Ce que ces épreuves tiennent :
 *
 *  - une surveillance SUSPENDUE ne court pas : ni minuterie, ni échéance, ni ré-armement par un état
 *    publié, ni repousse par un signal ;
 *  - la REPRISE pose un délai PLEIN et neuf, et seulement sur un coffre `ouvert` ;
 *  - le démarrage suspend AVANT de solliciter le Worker, et la conclusion — succès ou échec —
 *    reprend ;
 *  - les barrières du guest ne deviennent pas un signal d'activité : après le démarrage, le coffre se
 *    verrouille seul à son échéance.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DECLENCHEURS,
  DELAI_INACTIVITE_MS,
  surveillanceDInactivite,
} from "../../src/coquille/verrouillage.mjs";
import { brancherLesGestesDuCycle } from "../../src/coquille/gestes-du-cycle.mjs";
import { ETATS_DU_VOLUME } from "../../src/coquille/etat-de-la-coquille.mjs";

const MINUTE_MS = 60_000;

/** Une horloge et un ordonnanceur feints, pilotés à la milliseconde. */
function tempsFeint() {
  let instant = 0;
  let suivant = 1;
  const minuteries = new Map();
  return {
    maintenant: () => instant,
    planifier: (geste, delai) => {
      const identifiant = suivant;
      suivant += 1;
      minuteries.set(identifiant, { geste, echeance: instant + delai });
      return identifiant;
    },
    annuler: (identifiant) => minuteries.delete(identifiant),
    avancerDe(millisecondes) {
      const cible = instant + millisecondes;
      for (;;) {
        const echues = [...minuteries.entries()]
          .filter(([, minuterie]) => minuterie.echeance <= cible)
          .sort((gauche, droite) => gauche[1].echeance - droite[1].echeance);
        if (echues.length === 0) break;
        const [identifiant, minuterie] = echues[0];
        minuteries.delete(identifiant);
        instant = minuterie.echeance;
        minuterie.geste();
      }
      instant = cible;
    },
    get armees() {
      return minuteries.size;
    },
  };
}

function surveillanceFeinte() {
  const temps = tempsFeint();
  const verrouillages = [];
  const surveillance = surveillanceDInactivite({
    maintenant: temps.maintenant,
    planifier: temps.planifier,
    annuler: temps.annuler,
    verrouiller: () => verrouillages.push(temps.maintenant()),
  });
  return { temps, surveillance, verrouillages };
}

// --- La SURVEILLANCE suspendue ----------------------------------------------------------------------

test("une surveillance SUSPENDUE ne verrouille pas, même bien au-delà du délai", () => {
  const { surveillance, temps, verrouillages } = surveillanceFeinte();
  surveillance.armer(ETATS_DU_VOLUME.ouvert);
  temps.avancerDe(5 * MINUTE_MS);

  surveillance.suspendre();
  assert.equal(surveillance.armee(), false, "la suspension laisse la surveillance armée");
  assert.equal(temps.armees, 0, "une minuterie survit à la suspension");
  assert.equal(surveillance.echeanceMs(), null, "une échéance survit à la suspension");

  // Pendant un boot, la page RÉ-ARME à chaque réponse d'état : la suspension doit tenir contre elle.
  assert.equal(surveillance.armer(ETATS_DU_VOLUME.ouvert), false, "un état publié a ré-armé");
  assert.equal(surveillance.signaler("clavier"), false, "un signal a ré-armé");
  assert.equal(surveillance.verifierLEcheance(), false, "une vérification a verrouillé");
  temps.avancerDe(15 * MINUTE_MS);
  assert.deepEqual(verrouillages, [], "le coffre s'est verrouillé pendant la suspension");
  assert.equal(temps.armees, 0);
});

test("la REPRISE pose un délai PLEIN et neuf, et les barrières ne le repoussent pas", () => {
  const { surveillance, temps, verrouillages } = surveillanceFeinte();
  surveillance.armer(ETATS_DU_VOLUME.ouvert);
  temps.avancerDe(9 * MINUTE_MS);
  surveillance.suspendre();
  temps.avancerDe(14 * MINUTE_MS);

  assert.equal(surveillance.reprendre(ETATS_DU_VOLUME.ouvert), true);
  const reprise = temps.maintenant();
  assert.equal(surveillance.echeanceMs(), reprise + DELAI_INACTIVITE_MS, "le délai n'est pas neuf");

  // Les battements du guest ne sont pas une personne : une application qui tourne ne repousse rien.
  temps.avancerDe(DELAI_INACTIVITE_MS / 2);
  assert.equal(surveillance.signaler("barriere"), false);
  temps.avancerDe(DELAI_INACTIVITE_MS / 2 - 1);
  assert.deepEqual(verrouillages, [], "verrouillé avant le délai plein");
  temps.avancerDe(1);
  assert.deepEqual(verrouillages, [reprise + DELAI_INACTIVITE_MS]);
});

test("la reprise sur un coffre NON ouvert n'arme rien, mais lève la suspension", () => {
  const { surveillance, temps } = surveillanceFeinte();
  surveillance.suspendre();
  assert.equal(surveillance.reprendre(ETATS_DU_VOLUME.verrouille), false);
  assert.equal(temps.armees, 0, "armée sur un coffre verrouillé");
  assert.equal(surveillance.armer(ETATS_DU_VOLUME.ouvert), true, "la suspension n'est pas levée");
});

// --- Le GESTE de démarrage suspend, sa conclusion reprend -------------------------------------------

function liaisonFeinte(journal, demander) {
  return {
    racine: { querySelector: () => null },
    demander,
    cycle: { issueDe: () => null, conclure: () => {}, releve: () => [] },
    rapport: { etat: ETATS_DU_VOLUME.ouvert },
    publier: () => {},
    accepteLeVerrouillage: () => true,
    preparerLeStockage: async () => "app:epreuve",
    avantDemarrage: () => journal.push("avant-demarrage"),
    apresDemarrage: () => journal.push("apres-demarrage"),
    apresVerrouillage: () => {},
  };
}

test("le démarrage SUSPEND avant de solliciter le Worker, et reprend à sa conclusion", async () => {
  const journal = [];
  const liaison = liaisonFeinte(journal, async (type) => {
    journal.push(`demande:${type}`);
    return { demarree: true, etat: ETATS_DU_VOLUME.ouvert, counts: {}, installation: {} };
  });
  await brancherLesGestesDuCycle(liaison).demarrerLApplication();
  assert.deepEqual(journal, ["avant-demarrage", "demande:application", "apres-demarrage"]);
});

test("un démarrage qui ÉCHOUE reprend quand même : le coffre ne reste pas sans délai", async () => {
  const journal = [];
  const liaison = liaisonFeinte(journal, async (type) => {
    journal.push(`demande:${type}`);
    throw Object.assign(new Error("boot refusé"), { code: "VAULT_X" });
  });
  await brancherLesGestesDuCycle(liaison).demarrerLApplication();
  assert.deepEqual(journal, ["avant-demarrage", "demande:application", "apres-demarrage"]);
});

// --- Le MONTAGE : la surveillance réelle et les gestes réels, câblés comme la page ------------------

/**
 * Le câblage de `public/coquille/verrouillage-et-fins-d-onglet.mjs`, recopié : la suspension au
 * départ du démarrage, la reprise et le verrouillage dû à sa conclusion.
 */
function coquilleFeinte({ bootQuiEchoue = false } = {}) {
  const temps = tempsFeint();
  const journal = [];
  const rapport = { etat: ETATS_DU_VOLUME.ouvert };
  let verrouillerLeCoffre = null;
  const surveillance = surveillanceDInactivite({
    maintenant: temps.maintenant,
    planifier: temps.planifier,
    annuler: temps.annuler,
    verrouiller: () => void verrouillerLeCoffre?.(DECLENCHEURS.inactivite),
  });
  let libererLeBoot = () => {};
  const bootEnVol = new Promise((rendre) => {
    libererLeBoot = rendre;
  });
  const gestes = brancherLesGestesDuCycle({
    racine: { querySelector: () => null },
    demander: async (type) => {
      journal.push(`demande:${type}`);
      if (type !== "application") return { etat: ETATS_DU_VOLUME.verrouille, barrieres: 0 };
      await bootEnVol;
      if (bootQuiEchoue) throw Object.assign(new Error("boot refusé"), { code: "VAULT_X" });
      return { demarree: true, etat: ETATS_DU_VOLUME.ouvert, counts: {}, installation: {} };
    },
    cycle: { issueDe: () => null, conclure: () => {}, releve: () => [] },
    rapport,
    publier: () => {},
    accepteLeVerrouillage: () => true,
    preparerLeStockage: async () => "app:epreuve",
    apresRefusDOrdre: (code, declencheur) => {
      journal.push(`refus-d-ordre:${declencheur}`);
      if (declencheur === DECLENCHEURS.inactivite) surveillance.noterUnVerrouillageDu();
      surveillance.armer(rapport.etat);
    },
    apresVerrouillage: (declencheur) => journal.push(`verrouille:${declencheur}`),
    avantDemarrage: () => surveillance.suspendre(),
    apresDemarrage: () => {
      surveillance.reprendre(rapport.etat);
      surveillance.jouerLeVerrouillageDu();
    },
  });
  verrouillerLeCoffre = gestes.verrouillerLeCoffre;
  surveillance.armer(rapport.etat);
  return { temps, surveillance, gestes, journal, libererLeBoot };
}

/** Laisse passer les tours de boucle d'un geste asynchrone. */
const tourDeBoucle = () => new Promise((rendre) => setTimeout(rendre, 0));

for (const bootQuiEchoue of [false, true]) {
  const issue = bootQuiEchoue ? "échoue" : "aboutit";
  test(`un démarrage de QUATORZE minutes qui ${issue} n'est pas coupé, et le délai repart plein`, async () => {
    const coquille = coquilleFeinte({ bootQuiEchoue });
    // La personne a lu deux minutes avant de cliquer : ce temps-là ne se reporte pas après le boot.
    coquille.temps.avancerDe(2 * MINUTE_MS);
    const boot = coquille.gestes.demarrerLApplication();
    await Promise.resolve();

    coquille.temps.avancerDe(14 * MINUTE_MS);
    await tourDeBoucle();
    assert.ok(
      !coquille.journal.some((ligne) => ligne.startsWith("refus-d-ordre:")),
      "le délai est tombé pendant le démarrage",
    );
    assert.equal(coquille.surveillance.verrouillageDu(), false, "un verrouillage est resté DÛ");

    coquille.libererLeBoot();
    await boot;
    await tourDeBoucle();
    const conclusion = coquille.temps.maintenant();
    assert.ok(
      !coquille.journal.some((ligne) => ligne.startsWith("verrouille:")),
      "le coffre s'est verrouillé à la conclusion du démarrage",
    );
    assert.equal(coquille.surveillance.echeanceMs(), conclusion + DELAI_INACTIVITE_MS);

    // Et le verrouillage par inactivité reste atteignable : à l'échéance pleine, il part.
    coquille.temps.avancerDe(DELAI_INACTIVITE_MS);
    await tourDeBoucle();
    assert.ok(coquille.journal.includes(`verrouille:${DECLENCHEURS.inactivite}`));
  });
}
