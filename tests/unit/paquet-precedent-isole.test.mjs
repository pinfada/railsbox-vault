import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { construirePaquet } from "../../tools/paquet/contrat-du-paquet.mjs";
import { retenirPaquetPrecedent } from "../../tools/paquet/retenir-paquet-precedent.mjs";

const sha = (texte) => createHash("sha256").update(texte).digest("hex");
async function preparer(t) {
  const source = await mkdtemp(join(tmpdir(), "vault-precedent-source-"));
  const destination = await mkdtemp(join(tmpdir(), "vault-precedent-dest-"));
  t.after(() =>
    Promise.all([rm(source, { recursive: true }), rm(destination, { recursive: true })]),
  );
  const partie = async (nom) => {
    const contenu = `octets ${nom}`;
    await writeFile(join(source, nom), contenu);
    await writeFile(join(source, `${nom}.gz`), contenu);
    return {
      name: nom,
      byteSize: Buffer.byteLength(contenu),
      sha256: sha(contenu),
      servi: {
        name: `${nom}.gz`,
        compression: "gzip",
        byteSize: Buffer.byteLength(contenu),
        sha256: sha(contenu),
      },
    };
  };
  const paquet = construirePaquet({
    application: { id: "app", version: "1.0.0", schema: "0" },
    image: await partie("app-1.0.0-aaaaaaaa.ext4"),
    graine: { ...(await partie("app-1.0.0-graine-bbbbbbbb.ext4")), disqueOctets: 4096 },
    exigences: { ruby: "3.3.12", rails: "8.1.3.1", debianSuite: "bookworm" },
    secretKeyBase: { derivation: "publique" },
    licence: "MIT",
    genereLe: "2026-11-30T00:00:00.000Z",
  });
  await writeFile(join(source, "paquet.json"), JSON.stringify(paquet));
  return { source, destination, paquet, application: { id: "app", version: "1.1.0" } };
}

test("conserve le contrat et les octets du paquet precedent", async (t) => {
  const options = await preparer(t);
  await retenirPaquetPrecedent(options);
  assert.deepEqual(
    JSON.parse(await readFile(join(options.destination, "paquet-precedent.json"))),
    options.paquet,
  );
  assert.equal(
    await readFile(join(options.destination, options.paquet.image.name), "utf8"),
    `octets ${options.paquet.image.name}`,
  );
});

test("refuse une autre application, une version non croissante et les octets alteres", async (t) => {
  const options = await preparer(t);
  await assert.rejects(
    retenirPaquetPrecedent({ ...options, application: { id: "autre", version: "2.0.0" } }),
    /meme application/,
  );
  await assert.rejects(
    retenirPaquetPrecedent({ ...options, application: { id: "app", version: "1.0.0" } }),
    /anterieure/,
  );
  await writeFile(join(options.source, options.paquet.image.name), "alteration");
  await assert.rejects(retenirPaquetPrecedent(options), /altere/);
});
