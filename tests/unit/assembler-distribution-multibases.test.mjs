import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { construirePaquet } from "../../tools/paquet/contrat-du-paquet.mjs";
import {
  assemblerDistributionMultibases,
  assemblerDistributionPaquet,
} from "../../tools/paquet/assembler-distribution-multibases.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

test("l'assemblage refuse un contenu altéré et ne remplace pas une sortie existante", async () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-test-distribution-"));
  try {
    const dossierRuntime = join(dossier, "runtime");
    const dossierPaquet = join(dossier, "paquet");
    const sortie = join(dossier, "sortie");
    mkdirSync(dossierRuntime);
    mkdirSync(dossierPaquet);
    const runtime = descripteurDEpreuve();
    runtime.prefixeDesArtefacts = "/artifacts/reference-image/";
    const contenu = gzipSync("contenu incorrect");
    runtime.rootfs = {
      ...runtime.rootfs,
      nom: "rootfs.gz",
      compression: "gzip",
      transfertOctets: contenu.length,
    };
    const image = (nom, octets, sha256) => ({
      name: nom,
      byteSize: octets,
      sha256,
      servi: { name: `${nom}.gz`, compression: "gzip", byteSize: 1024, sha256: "c".repeat(64) },
    });
    const paquet = construirePaquet({
      application: runtime.application,
      image: image("app.ext4", 147849216, "b".repeat(64)),
      graine: { ...image("graine.ext4", 536870912, "d".repeat(64)), disqueOctets: 536870912 },
      exigences: { ruby: "3.3.12", rails: "8.1.3", debianSuite: "bookworm" },
      secretKeyBase: { derivation: "coffre" },
      licence: "test",
      genereLe: "2026-01-01T00:00:00Z",
    });
    paquet.experimental = {
      version: 1,
      declaration: {
        schema: runtime.application.schema,
        schemas: { primary: runtime.application.schema, cache: "1" },
        variables: [],
        empreinteInventaire: "a".repeat(64),
      },
    };
    writeFileSync(
      join(dossierRuntime, "runtime-multibases-experimental.json"),
      JSON.stringify(runtime),
    );
    writeFileSync(join(dossierRuntime, "rootfs.gz"), contenu);
    writeFileSync(
      join(dossierPaquet, "paquet-multibases-experimental.json"),
      JSON.stringify(paquet),
    );
    await assert.rejects(
      assemblerDistributionMultibases({ dossierPaquet, dossierRuntime, sortie }),
      /décompressé incohérent/,
    );
    assert.throws(() => readFileSync(join(sortie, "artifacts", "application.json")), {
      code: "ENOENT",
    });
    const standard = { ...paquet };
    delete standard.experimental;
    writeFileSync(join(dossierPaquet, "paquet.json"), JSON.stringify(standard));
    const sortieStandard = join(dossier, "sortie-standard");
    await assert.rejects(
      assemblerDistributionPaquet({ dossierPaquet, dossierRuntime, sortie: sortieStandard }),
      /décompressé incohérent/,
    );
    assert.throws(() => readFileSync(join(sortieStandard, "artifacts", "application.json")), {
      code: "ENOENT",
    });
    const occupe = join(dossier, "occupe");
    mkdirSync(occupe);
    writeFileSync(join(occupe, "existant"), "intact");
    await assert.rejects(
      assemblerDistributionMultibases({ dossierPaquet, dossierRuntime, sortie: occupe }),
      /doit être vide/,
    );
    assert.equal(readFileSync(join(occupe, "existant"), "utf8"), "intact");
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
