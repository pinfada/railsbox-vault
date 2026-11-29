import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { canoniserInventaire, empreinteInventaire } from "../../src/vm/empreinte-inventaire.mjs";

const inventaire = {
  schemas: { primary: "12", cache: "2" },
  migrations: { primary: ["12", "1"], cache: ["2"] },
};

test("l'empreinte canonique est stable malgré l'ordre des bases et des migrations", async () => {
  const canonique = '{"cache":["2"],"primary":["1","12"]}';
  assert.equal(canoniserInventaire(inventaire), canonique);
  assert.equal(
    await empreinteInventaire(inventaire),
    createHash("sha256").update(canonique).digest("hex"),
  );
  assert.equal(
    await empreinteInventaire({
      schemas: { cache: "2", primary: "12" },
      migrations: { cache: ["2"], primary: ["1", "12"] },
    }),
    await empreinteInventaire(inventaire),
  );
});

test("refuse les bases, historiques et maxima incohérents", () => {
  for (const mauvais of [
    { schemas: { primary: "1" }, migrations: {} },
    { schemas: { primary: "1" }, migrations: { primary: ["1", "1"] } },
    { schemas: { primary: "1" }, migrations: { primary: ["01"] } },
    { schemas: { primary: "2" }, migrations: { primary: ["1"] } },
  ])
    assert.throws(() => canoniserInventaire(mauvais), /invalide|incohérent/);
});
