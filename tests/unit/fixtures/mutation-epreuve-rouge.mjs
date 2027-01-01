import assert from "node:assert/strict";
import { test } from "node:test";

test("témoin nommé de l'échec initial", () => {
  assert.fail("échec initial délibéré");
});
