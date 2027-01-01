import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { verifierControleCourriels } from "../../tools/vm/banc-environnement-hebergeur.mjs";
import { CHEMIN_MANIFESTE, raisonDIndisponibilite } from "../../tools/vm/boot-reference.mjs";

const raison = raisonDIndisponibilite();
const exige = process.env.CI === "true" || process.env.VAULT_VM_EXIGER === "1";

test(
  "le canal CTL lit, vide et retrouve un job asynchrone après reprise",
  { skip: exige ? false : (raison ?? false), timeout: 1_300_000 },
  async () => {
    assert.equal(raison, null, `L'épreuve guest est exigée. ${raison}`);
    const manifeste = JSON.parse(readFileSync(CHEMIN_MANIFESTE, "utf8"));
    await verifierControleCourriels(manifeste);
  },
);
