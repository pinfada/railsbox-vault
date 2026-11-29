import assert from "node:assert/strict";
import test from "node:test";
import {
  inscrireLIntention,
  suivreLeConstat,
} from "../../src/coquille/mise-a-jour-applicative.mjs";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import { lireUneLigne } from "../../src/vm/constat-de-schema.mjs";
import { createManifest } from "../../src/vm/volume-manifest.mjs";

const schemas = (cache) => ({ primary: "5", cache });
const application = {
  id: "app",
  version: "1.1.0",
  schema: "5",
  schemas: schemas("2"),
  empreinteInventaire: "b".repeat(64),
};
const avant = () =>
  createManifest({
    formatVersion: 5,
    runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
    app: {
      id: "app",
      version: "1.0.0",
      schema: "5",
      schemas: schemas("1"),
      empreinteInventaire: "a".repeat(64),
    },
    volumeSize: SECTOR_SIZE * 8,
    identity: { algorithm: "sha-256", digest: null },
    volume: { id: "0123456789abcdef0123456789abcdef", algorithm: "aes-256-gcm" },
  });

test("le constat multiple doit suivre la fin de la migration et ne peut être ambigu", () => {
  assert.equal(
    lireUneLigne(null, '[schema] bases {"primary":"5","cache":"2"}').refus,
    "marqueur-invalide",
  );
  const premier = lireUneLigne(null, "[schema] migration jouee de=5 vers=5 ms=1").constat;
  assert.equal(lireUneLigne(premier, "[schema] bases texte").refus, "marqueur-invalide");
  const lu = lireUneLigne(premier, '[schema] bases {"primary":"5","cache":"2"}');
  assert.deepEqual(lu.constat.schemas, schemas("2"));
  const empreinte = "b".repeat(64);
  assert.equal(
    lireUneLigne(lu.constat, `[schema] inventaire ${empreinte}`).constat.empreinteInventaire,
    empreinte,
  );
  assert.equal(
    lireUneLigne(lu.constat, "[schema] inventaire incorrect").refus,
    "marqueur-invalide",
  );
  assert.equal(
    lireUneLigne(premier, `[schema] inventaire ${empreinte}`).refus,
    "marqueur-invalide",
  );
  assert.equal(
    lireUneLigne(lu.constat, '[schema] bases {"primary":"5"}').refus,
    "marqueur-invalide",
  );
});

test("l'intention conserve toutes les bases et n'est pas confondue avec une autre cible", async () => {
  const ecrits = [];
  const inscrire = async (_nom, m) => ecrits.push(m);
  const prepare = { migration: true, manifeste: avant(), descripteur: { application } };
  assert.equal(await inscrireLIntention({ nom: "application", prepare, inscrire }), true);
  assert.deepEqual(ecrits[0].app.migration.schemas, schemas("2"));
  assert.equal(ecrits[0].app.migration.empreinteInventaire, "b".repeat(64));
  assert.equal(
    await inscrireLIntention({
      nom: "application",
      prepare: { ...prepare, manifeste: ecrits[0] },
      inscrire,
    }),
    false,
  );
  assert.equal(
    await inscrireLIntention({
      nom: "application",
      prepare: {
        ...prepare,
        manifeste: ecrits[0],
        descripteur: { application: { ...application, schemas: schemas("3") } },
      },
      inscrire,
    }),
    true,
  );
  assert.equal(
    await inscrireLIntention({
      nom: "application",
      prepare: {
        ...prepare,
        manifeste: ecrits[0],
        descripteur: { application: { ...application, empreinteInventaire: "c".repeat(64) } },
      },
      inscrire,
    }),
    true,
  );
});

test("le manifeste ne suit qu'un constat complet correspondant à toutes les bases", async () => {
  const ecrits = [];
  const base = {
    nom: "application",
    manifeste: avant(),
    application,
    inscrire: async (_nom, m) => ecrits.push(m),
  };
  const constat = {
    volume: "5",
    refus: null,
    migration: { jouee: true, vers: "5" },
    empreinteInventaire: "b".repeat(64),
  };
  for (const valeur of [undefined, schemas("1"), { primary: "6", cache: "2" }]) {
    assert.equal(
      (await suivreLeConstat({ ...base, constat: { ...constat, schemas: valeur } })).ecrit,
      false,
    );
  }
  for (const empreinteInventaire of [undefined, "a".repeat(64)]) {
    assert.equal(
      (
        await suivreLeConstat({
          ...base,
          constat: { ...constat, schemas: schemas("2"), empreinteInventaire },
        })
      ).ecrit,
      false,
    );
  }
  assert.equal(
    (await suivreLeConstat({ ...base, constat: { ...constat, schemas: schemas("2") } })).ecrit,
    true,
  );
  assert.deepEqual(ecrits[0].app.schemas, schemas("2"));
  assert.equal(ecrits.length, 1);
});
