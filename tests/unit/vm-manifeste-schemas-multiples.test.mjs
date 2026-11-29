import assert from "node:assert/strict";
import test from "node:test";
import { SECTOR_SIZE } from "../../src/vm/block-geometry.mjs";
import {
  createManifest,
  evaluateCompatibility,
  manifesteAvecApplication,
  manifesteAvecIntention,
  parseManifest,
  serializeManifest,
} from "../../src/vm/volume-manifest.mjs";

function champs(formatVersion, app) {
  return {
    formatVersion,
    app,
    runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
    volumeSize: SECTOR_SIZE * 8,
    identity: { algorithm: "sha-256", digest: null },
    volume: { id: "0123456789abcdef0123456789abcdef", algorithm: "aes-256-gcm" },
  };
}

test("les schémas multiples ne peuvent pas être écrits dans le format actuel", () => {
  assert.throws(
    () =>
      createManifest(
        champs(4, {
          id: "app",
          version: "1.0.0",
          schema: "1",
          schemas: { primary: "1", cache: "2" },
        }),
      ),
    /Schémas multiples invalides/,
  );
});

test("le contrat expérimental conserve l'intention et reste refusé par le runtime actuel", () => {
  const app = {
    id: "app",
    version: "1.0.0",
    schema: "1",
    schemas: { primary: "1", cache: "2" },
    empreinteInventaire: "a".repeat(64),
  };
  const avant = createManifest(champs(5, app));
  assert.equal(evaluateCompatibility(avant).readable, false);
  const intention = manifesteAvecIntention(avant, {
    version: "1.1.0",
    schema: "1",
    schemas: { primary: "1", cache: "3" },
    empreinteInventaire: "b".repeat(64),
  });
  assert.deepEqual(parseManifest(serializeManifest(intention)).app.migration.schemas, {
    primary: "1",
    cache: "3",
  });
  const apres = manifesteAvecApplication(intention, {
    version: "1.1.0",
    schema: "1",
    schemas: { primary: "1", cache: "3" },
    empreinteInventaire: "b".repeat(64),
  });
  assert.deepEqual(parseManifest(serializeManifest(apres)).app.schemas, {
    primary: "1",
    cache: "3",
  });
  assert.equal(apres.app.migration, undefined);
  assert.equal(apres.app.empreinteInventaire, "b".repeat(64));
});

test("un vecteur incohérent ou absent de l'intention est refusé", () => {
  const app = {
    id: "app",
    version: "1.0.0",
    schema: "1",
    schemas: { primary: "2" },
    empreinteInventaire: "a".repeat(64),
  };
  assert.throws(() => createManifest(champs(5, app)), /Schémas multiples invalides/);
  app.schemas.primary = "1";
  const avant = createManifest(champs(5, app));
  assert.throws(
    () => manifesteAvecIntention(avant, { version: "1.1.0", schema: "2" }),
    /présents ensemble/,
  );
  assert.throws(
    () => manifesteAvecApplication(avant, { version: "1.1.0", schema: "1" }),
    /schémas multiples constatés/,
  );
  assert.throws(
    () => createManifest(champs(5, { ...app, empreinteInventaire: undefined })),
    /Empreinte/,
  );
  assert.throws(
    () => manifesteAvecIntention(avant, { version: "1.1.0", schema: "1", schemas: app.schemas }),
    /Empreinte/,
  );
});
