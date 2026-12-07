/**
 * Le module vendu ne suppose AUCUN `Buffer` global (#347, tranche 3). Un navigateur et un Worker n'en
 * ont pas : `@sigstore/protobuf-specs` écrit `globalThis.Buffer.from(…)`, que le bundle doit lier au
 * paquet `buffer` embarqué. Le défaut a été relevé par l'épreuve Chromium
 * (`tests/browser/distribution-signee.spec.mjs`) — Node, qui a un `Buffer` global, ne le voyait pas.
 *
 * L'épreuve tourne dans un PROCESSUS À PART : elle retire `Buffer` du global, ce qu'aucun autre test du
 * processus courant ne doit subir.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));

test("le bundle ne lit jamais `globalThis.Buffer` : il le lie au paquet embarqué", async () => {
  const code = await readFile(`${RACINE}vendor/sigstore/verificateur-sigstore.mjs`, "utf8");
  assert.equal(code.includes("globalThis.Buffer"), false);
});

test("la construction lie `globalThis.Buffer` au paquet embarqué : le code produit ne le lit jamais", async () => {
  const { construire } = await import("../../tools/vendre-sigstore/construire.mjs");
  const { code } = await construire();
  assert.equal(code.includes("globalThis.Buffer"), false);
});

test("sans `Buffer` global, le module vendu lit et vérifie un vrai bundle", () => {
  const script = `
    import { readFile } from "node:fs/promises";
    const lire = async (chemin) => JSON.parse(await readFile(chemin, "utf8"));
    const bundle = await lire(${JSON.stringify(`${RACINE}tests/fixtures/sigstore/semver-7.7.3.sigstore.json`)});
    const racine = await lire(${JSON.stringify(`${RACINE}vendor/sigstore/trusted_root.json`)});
    delete globalThis.Buffer;
    if (typeof globalThis.Buffer !== "undefined") throw new Error("Buffer n'a pas pu être retiré");
    const { verifierBundleSigstore } = await import(${JSON.stringify(`${RACINE}src/coquille/verificateur-sigstore.mjs`)});
    const r = await verifierBundleSigstore({ bundle, racine });
    if (r.ok !== true) throw new Error("verdict : " + JSON.stringify(r));
    process.stdout.write("OK " + r.certificat.urlDepot);
  `;
  const sortie = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  assert.equal(sortie, "OK https://github.com/npm/node-semver");
});
