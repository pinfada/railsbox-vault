import assert from "node:assert/strict";
import test from "node:test";
import { importerDepuisGit } from "../../tools/paquet/importer-git.mjs";

test("une fabrication reste bloquee tant que la sortie isolee n'est pas disponible", async () => {
  await assert.rejects(importerDepuisGit("https://example.com/app.git"), /sortie isol/);
});
