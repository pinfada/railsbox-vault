import assert from "node:assert/strict";
import test from "node:test";
import { declarationApplicativeValide } from "../../src/coquille/declaration-applicative.mjs";

test("accepte une déclaration de bases et de noms sans valeurs", () => {
  assert.equal(
    declarationApplicativeValide({
      schema: "10",
      schemas: { primary: "10", cache: "1", queue: "1" },
      empreinteInventaire: "a".repeat(64),
      variables: ["APP_PASSWORD"],
    }),
    true,
  );
  assert.equal(
    declarationApplicativeValide({
      schema: "0",
      schemas: { primary: "0", cache: "0" },
      empreinteInventaire: "a".repeat(64),
      variables: [],
    }),
    true,
  );
});

test("refuse les versions incohérentes, les noms réservés et les déclarations mal formées", () => {
  const empreinteInventaire = "a".repeat(64);
  for (const application of [
    null,
    {},
    { schema: "1", schemas: { primary: "2" }, variables: [], empreinteInventaire },
    { schema: "0", schemas: { primary: "0" }, variables: ["RUBYOPT"], empreinteInventaire },
    {
      schema: "0",
      schemas: { primary: "0" },
      variables: ["APP_KEY", "APP_KEY"],
      empreinteInventaire,
    },
    {
      schema: "0",
      schemas: { primary: "0" },
      variables: { APP_PASSWORD: "secret" },
      empreinteInventaire,
    },
    { schema: "0", schemas: { primary: "0" }, variables: [] },
    { schema: "0", schemas: { primary: "0" }, variables: [], empreinteInventaire: "x".repeat(64) },
  ]) {
    assert.equal(declarationApplicativeValide(application), false);
  }
});
