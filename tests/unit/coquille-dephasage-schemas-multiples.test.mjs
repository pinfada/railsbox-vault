import assert from "node:assert/strict";
import test from "node:test";
import { deciderLeDephasage, paquetADemarrer } from "../../src/coquille/dephasage.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";

const app = (version, cache) => ({
  id: "app",
  version,
  schema: "5",
  schemas: { primary: "5", cache },
  empreinteInventaire: cache.repeat(64),
});

test("une empreinte différente exige une migration même si les maxima sont identiques", () => {
  const coffre = app("1.0.0", "1");
  const modifiee = { ...app("1.1.0", "1"), empreinteInventaire: "f".repeat(64) };
  assert.equal(decision(coffre, modifiee).migration, true);
  assert.equal(decision(coffre, { ...modifiee, version: "1.0.0" }).code, C.schemaDivergent);
  assert.equal(
    decision(coffre, modifiee, { ...coffre, empreinteInventaire: "e".repeat(64) }).plusTard,
    false,
  );
});
const decision = (volume, servie, precedent, migration) =>
  deciderLeDephasage({
    manifeste: { app: { ...volume, ...(migration ? { migration } : {}) } },
    descripteur: {
      application: servie,
      ...(precedent ? { precedent: { application: precedent } } : {}),
    },
  });

test("une modification secondaire déclenche une migration et conserve la version précédente", () => {
  const d = decision(app("1.0.0", "1"), app("1.1.0", "2"), app("1.0.0", "1"));
  assert.equal(d.migration, true);
  assert.equal(d.plusTard, true);
  assert.deepEqual(paquetADemarrer(d).application.schemas, { primary: "5", cache: "1" });
});

test("aucune ouverture antérieure ou retour à un paquet précédent divergent", () => {
  assert.equal(decision(app("1.0.0", "2"), app("1.1.0", "1")).code, C.applicationAnterieure);
  assert.equal(decision(app("1.0.0", "1"), app("1.1.0", "2"), app("1.0.0", "0")).plusTard, false);
  assert.equal(decision(app("1.0.0", "1"), app("1.0.0", "2")).code, C.schemaDivergent);
});

test("la reprise interdit une cible secondaire antérieure ou inconnue", () => {
  const ancienne = app("1.0.0", "1");
  const cible = app("1.1.0", "3");
  assert.equal(decision(ancienne, app("1.2.0", "2"), null, cible).code, C.miseAJourInterrompue);
  assert.equal(
    decision(ancienne, app("1.2.0", "3"), null, { version: "1.1.0", schema: "5" }).code,
    C.miseAJourInterrompue,
  );
  assert.equal(decision(ancienne, app("1.2.0", "3"), null, cible).reprise, true);
  assert.equal(
    decision(ancienne, { ...app("1.2.0", "3"), empreinteInventaire: "f".repeat(64) }, null, cible)
      .code,
    C.miseAJourInterrompue,
  );
});
