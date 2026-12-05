import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fabriquerLePaquet } from "../../tools/paquet/fabriquer-paquet.mjs";

test("la retention agit dans la sortie isolee fournie", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-paquet-isole-"));
  try {
    const paquet = { application: { id: "app", version: "1.0.0" }, image: { name: "image.ext4" } };
    writeFileSync(join(dossier, "paquet.json"), JSON.stringify(paquet));
    writeFileSync(join(dossier, "image.ext4"), "temoin");
    await fabriquerLePaquet(["--courant-devient-precedent"], { dossierArtefacts: dossier });
    assert.deepEqual(JSON.parse(readFileSync(join(dossier, "paquet-precedent.json"))), paquet);
    assert.equal(readFileSync(join(dossier, "image.ext4"), "utf8"), "temoin");
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
