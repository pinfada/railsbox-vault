import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  WORKFLOW_APPLICATION_TIERCE,
  WORKFLOW_REFERENCE,
} from "../../src/coquille/identite-editeur.mjs";

for (const workflow of [WORKFLOW_REFERENCE, WORKFLOW_APPLICATION_TIERCE]) {
  const contenu = await readFile(new URL(`../../${workflow}`, import.meta.url), "utf8");
  test(`${workflow} dépose sur Pages seulement les octets attestés et vérifiés`, () => {
    const jobs = contenu.split(/\n(?= {2}[\w-]+:\n)/u);
    const signature = jobs.find((job) => job.includes("actions/attest-build-provenance@"));
    assert.ok(signature);
    assert.match(signature, /^ {4}runs-on: ubuntu-24\.04$/mu);
    assert.match(
      signature,
      /permissions:\n {6}contents: read\n {6}id-token: write\n {6}attestations: write/u,
    );
    const etapes = [
      "node tools/publier-distribution-signee.mjs preparer",
      "uses: actions/attest-build-provenance@",
      "subject-path: site-distribution/artifacts/application.json",
      'cp -- "$BUNDLE" site-distribution/artifacts/application.json.sigstore.json',
      "node tools/publier-distribution-signee.mjs verifier",
      "uses: actions/upload-pages-artifact@",
      "path: site-distribution",
    ];
    let position = -1;
    for (const etape of etapes) {
      position = signature.indexOf(etape, position + 1);
      assert.notEqual(position, -1, etape);
    }
    const pages = jobs.find((job) => job.includes("actions/deploy-pages@"));
    assert.ok(pages);
    const nomDuJob = signature.match(/^ {2}([\w-]+):/mu)[1];
    assert.ok(pages.includes(`    needs: ${nomDuJob}\n`));
    assert.match(pages, /environment:\n {6}name: github-pages\n/u);
  });
}
