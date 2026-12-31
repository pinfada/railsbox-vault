import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { INSTANTANE_ERROR_CODES } from "../../src/vm/instantane/instantane-errors.mjs";
import {
  neutraliserGardesInstantanePerime,
  remplacerStrict,
} from "../e2e/postgresql-instantane-temoin.mjs";
import {
  constaterRepriseParInstantane,
  evaluerReleveE4,
  verifierPaquetTemoin,
} from "../e2e/postgresql-instantane-verdict.mjs";

function releveValide() {
  return {
    noteA: { libelle: "note A", acquittee: true },
    verrouillage: {
      instantaneApplication: {
        nom: "application.instantane",
        present: true,
        octets: 250_000_000,
        generationEnTete: 77,
        modifieLe: 1_700_000_000_000,
      },
    },
    reprise1: {
      instantaneUtilise: true,
      installee: false,
      instantane: { utilise: true, motif: null },
      noteAListee: true,
    },
    noteB: { libelle: "note B", acquittee: true },
    mortOnglet: { geste: "Browser.crash", crashConstate: true },
    avantReprise2: {
      instantaneApplication: {
        nom: "application.instantane",
        present: true,
        octets: 250_000_000,
        generationEnTete: 77,
        modifieLe: 1_700_000_000_000,
      },
    },
    reprise2: {
      instantaneUtilise: false,
      installee: false,
      instantane: { utilise: false, motif: INSTANTANE_ERROR_CODES.ecartGeneration },
    },
    apresReprise2: {
      instantaneApplication: {
        nom: "application.instantane",
        present: false,
        octets: 0,
        generationEnTete: null,
        modifieLe: null,
      },
    },
    relectureApresReprise2: {
      noteAListee: true,
      noteBListee: true,
    },
    noteC: { libelle: "note C", acquittee: true, listee: true },
    erreurs: [],
  };
}

test("un relevé E4 conforme passe toutes les vérifications", () => {
  const verdict = evaluerReleveE4(releveValide());
  assert.deepEqual(verdict, { ok: true, echecs: [] });
});

test("le motif ECART_REGION est aussi accepté comme écart d'instantané périmé", () => {
  const releve = releveValide();
  releve.reprise2.instantane.motif = INSTANTANE_ERROR_CODES.ecartRegion;
  assert.equal(evaluerReleveE4(releve).ok, true);
});

test("un démarrage à froid à la première réouverture fait échouer E4 en le disant", () => {
  const constat = constaterRepriseParInstantane({
    instantaneUtilise: false,
    instantane: { utilise: false, motif: "absent" },
  });
  assert.equal(constat.ok, false);
  assert.match(constat.message, /démarré à froid/);
  assert.match(constat.message, /motif=absent/);

  const releve = releveValide();
  releve.reprise1.instantaneUtilise = false;
  releve.reprise1.instantane = { utilise: false, motif: "absent" };
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.echecs.some((m) => /démarré à froid/.test(m)));
});

test("témoin rouge : l'épreuve rougit si l'instantané périmé est repris à la deuxième réouverture", () => {
  const releve = releveValide();
  releve.reprise2.instantaneUtilise = true;
  releve.reprise2.instantane = { utilise: true, motif: null };
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.echecs.some((m) => /instantané périmé a été repris/.test(m)));
});

test("témoin rouge : l'épreuve rougit si la note B manque après la deuxième réouverture", () => {
  const releve = releveValide();
  releve.relectureApresReprise2.noteBListee = false;
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.echecs.some((m) => /note B.*absente/.test(m)));
});

test("un instantané absent au lieu de périmé à la deuxième réouverture fait échouer E4", () => {
  const releve = releveValide();
  releve.reprise2.instantane.motif = "absent";
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.echecs.some((m) => /motif d'écart/.test(m)));
});

test("un instantané périmé non retiré ou laissé à 0 octet dans l'OPFS fait échouer E4", () => {
  const releve = releveValide();
  releve.apresReprise2.instantaneApplication = {
    nom: "application.instantane",
    present: true,
    octets: 0,
    generationEnTete: null,
    modifieLe: null,
  };
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.echecs.some((m) => /n'a pas été retiré/.test(m)));

  const releveAncien = releveValide();
  releveAncien.apresReprise2.instantaneApplication = {
    nom: "application.instantane",
    present: true,
    octets: 250_000_000,
    generationEnTete: 77,
    modifieLe: 1_700_000_000_000,
  };
  assert.equal(evaluerReleveE4(releveAncien).ok, false);
});

test("un nouvel instantané capturé avant la coupure échoue avec un message distinct", () => {
  const releve = releveValide();
  releve.avantReprise2.instantaneApplication.generationEnTete = 78;
  const verdict = evaluerReleveE4(releve);
  assert.equal(verdict.ok, false);
  assert.ok(
    verdict.echecs.some((m) => /scénario non mesuré, un nouvel instantané a été capturé/.test(m)),
  );
});

test("un nouvel instantané plus récent capturé après la deuxième réouverture est distingué de l'ancien", () => {
  const releve = releveValide();
  releve.apresReprise2.instantaneApplication = {
    nom: "application.instantane",
    present: true,
    octets: 251_000_000,
    generationEnTete: 79,
    modifieLe: 1_700_000_010_000,
  };
  assert.equal(evaluerReleveE4(releve).ok, true);
});

test("un paquet inadapté est refusé explicitement", () => {
  const refus = verifierPaquetTemoin(
    { application: { id: "railsbox-reference" } },
    { idAttendu: "rails-new-postgresql", geste: "npm run app:paquet" },
  );
  assert.match(refus, /railsbox-reference/);
  assert.match(refus, /pas le témoin PostgreSQL/);
  assert.equal(
    verifierPaquetTemoin(
      { application: { id: "rails-new-postgresql" } },
      { idAttendu: "rails-new-postgresql", geste: "npm run app:paquet" },
    ),
    null,
  );
});

test("le témoin rouge exige exactement une occurrence et s'applique sur les sources livrées", () => {
  assert.throws(() => remplacerStrict("abc", "xyz", "123", "absent"), /0 occurrence/);
  assert.throws(() => remplacerStrict("aa", "a", "b", "double"), /2 occurrence/);
  assert.equal(remplacerStrict("a b c", "b", "X", "unique"), "a X c");

  const instantaneDeReprise = readFileSync("src/vm/instantane-de-reprise.mjs", "utf8");
  const adaptateur = readFileSync("src/vm/v86-buffer-adapter.mjs", "utf8");
  const modifie = neutraliserGardesInstantanePerime({ instantaneDeReprise, adaptateur });

  assert.notEqual(modifie.instantaneDeReprise, instantaneDeReprise);
  assert.notEqual(modifie.adaptateur, adaptateur);
  assert.doesNotMatch(modifie.instantaneDeReprise, /ecartDeLiaison\("generation"/);
  assert.doesNotMatch(modifie.instantaneDeReprise, /\["empreinteRegion"/);
  assert.doesNotMatch(modifie.adaptateur, /generation === liaison\.generation/);
});
