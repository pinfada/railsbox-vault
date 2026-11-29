import assert from "node:assert/strict";
import test from "node:test";
import { trameDesParametres } from "../../src/vm/parametres-applicatifs.mjs";

test("la trame contient les valeurs comme données UTF-8", () => {
  const valeur = "épreuve\n$(pas une commande)";
  const trame = trameDesParametres({ APP_PASSWORD: valeur }, ["APP_PASSWORD"]);
  assert.match(trame, /^@VLC1 [A-Za-z0-9+/=]+\n$/);
  assert.deepEqual(JSON.parse(Buffer.from(trame.slice(6).trim(), "base64").toString("utf8")), {
    APP_PASSWORD: valeur,
  });
  assert.equal(trame.includes(valeur), false);
});

test("refuse les variables réservées, inattendues et les valeurs invalides", () => {
  for (const nom of ["RUBYOPT", "CACHE_DATABASE_URL", "VAULT_TEST", "PGHOST"])
    assert.throws(() => trameDesParametres({ [nom]: "x" }, [nom]), TypeError);
  assert.throws(() => trameDesParametres({ APP_PASSWORD: "x" }, []), TypeError);
  assert.throws(() => trameDesParametres({ APP_PASSWORD: "\0" }, ["APP_PASSWORD"]), TypeError);
  assert.throws(
    () => trameDesParametres({ APP_PASSWORD: "x".repeat(4097) }, ["APP_PASSWORD"]),
    TypeError,
  );
  assert.throws(() => trameDesParametres({ APP_PASSWORD: "\ud800" }, ["APP_PASSWORD"]), TypeError);
});
