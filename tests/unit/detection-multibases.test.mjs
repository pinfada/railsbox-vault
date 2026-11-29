import assert from "node:assert/strict";
import test from "node:test";
import { detecterBasesSecondaires } from "../../tools/paquet/detection-multibases.mjs";

test("détecte les connexions nommées sans dépendre de l'identité de l'application", () => {
  const yaml = `default: &default
  adapter: postgresql
production:
  primary: &principal
    <<: *default
    database: une_application
  cache:
    <<: *principal
  queue:
    <<: *principal
  cable:
    <<: *principal
`;
  assert.deepEqual(detecterBasesSecondaires(yaml), ["cable", "cache", "queue"]);
});

test("ne confond pas une base unique avec des connexions nommées", () => {
  assert.deepEqual(detecterBasesSecondaires("production:\n  adapter: postgresql\n"), []);
});

test("refuse les noms incompatibles et une configuration sans base principale", () => {
  assert.throws(
    () => detecterBasesSecondaires("production:\n  cache:\n    adapter: postgresql\n"),
    /principale|noms/i,
  );
  assert.throws(
    () =>
      detecterBasesSecondaires(
        "production:\n  primary:\n    adapter: postgresql\n  BAD-NAME:\n    adapter: postgresql\n",
      ),
    /noms/i,
  );
});
