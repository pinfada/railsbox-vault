import assert from "node:assert/strict";
import test from "node:test";
import { construireAncreMigrations, trameAncreMigrations } from "../../src/vm/ancre-migrations.mjs";

const app = (cache, hash = "a") => ({
  id: "app",
  schema: "5",
  schemas: { primary: "5", cache },
  empreinteInventaire: hash.repeat(64),
});

test("une installation neuve et une ouverture normale produisent une ancre sans intention", () => {
  const application = app("1");
  const nouvelle = construireAncreMigrations({ manifeste: null, application });
  assert.deepEqual(nouvelle, {
    schemas: application.schemas,
    empreinteInventaire: "a".repeat(64),
    empreinteCible: "a".repeat(64),
  });
  assert.deepEqual(
    construireAncreMigrations({ manifeste: { app: application }, application }),
    nouvelle,
  );
  assert.match(trameAncreMigrations(nouvelle), /^@VLA1 [A-Za-z0-9+/]+=*\n$/);
});

test("une migration exige un geste et sa cible correspond à l'intention existante", () => {
  const ancien = app("1");
  const cible = app("2", "b");
  assert.throws(
    () => construireAncreMigrations({ manifeste: { app: ancien }, application: cible }),
    /autorisation/,
  );
  const ancre = construireAncreMigrations({
    manifeste: { app: ancien },
    application: cible,
    miseAJour: true,
  });
  assert.deepEqual(ancre.intention, cible.schemas);
  const reprise = {
    ...ancien,
    migration: {
      schema: cible.schema,
      schemas: cible.schemas,
      empreinteInventaire: cible.empreinteInventaire,
    },
  };
  assert.deepEqual(
    construireAncreMigrations({ manifeste: { app: reprise }, application: cible, miseAJour: true }),
    ancre,
  );
  assert.throws(
    () =>
      construireAncreMigrations({
        manifeste: { app: reprise },
        application: app("2", "c"),
        miseAJour: true,
      }),
    /intention/,
  );
  assert.throws(
    () =>
      construireAncreMigrations({
        manifeste: { app: cible },
        application: ancien,
        miseAJour: true,
      }),
    /incompatible/,
  );
  assert.throws(() => construireAncreMigrations({ manifeste: {}, application: cible }), /invalide/);
  assert.throws(() => trameAncreMigrations({ ...ancre, secret: "interdit" }), /invalide/);
});
