import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifierSourceImage } from "../../tools/publier.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

test("la source d'image est lisible, valide et séparée de la sortie avant tout effacement", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "vault-source-publication-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const source = join(parent, "distribution");
  const sortie = join(parent, "publication");
  await mkdir(join(source, "artifacts"), { recursive: true });
  await mkdir(join(sortie, "coquille"), { recursive: true });
  const temoin = join(sortie, "coquille", "existant");
  await writeFile(temoin, "intact");
  await assert.rejects(verifierSourceImage(source, sortie), /absent ou illisible/);
  await writeFile(join(source, "artifacts", "application.json"), "{}");
  await assert.rejects(verifierSourceImage(source, sortie), /descripteur.*refusé/i);
  await writeFile(
    join(source, "artifacts", "application.json"),
    JSON.stringify(descripteurDEpreuve()),
  );
  assert.equal(await verifierSourceImage(source, sortie), source);
  await assert.rejects(verifierSourceImage(source, join(source, "sortie")), /séparées/);
  await assert.rejects(verifierSourceImage(source, parent), /séparées/);
  const sortieLiee = join(parent, "sortie-liee");
  await mkdir(sortieLiee);
  await symlink(source, join(sortieLiee, "coquille"), "junction");
  await assert.rejects(verifierSourceImage(source, sortieLiee), /séparées/);
  assert.equal(await readFile(temoin, "utf8"), "intact");
});
