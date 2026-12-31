/**
 * Cliquet (#526) : l'épreuve de durabilité PostgreSQL E2 (`tests/e2e/durabilite-postgresql.spec.mjs`)
 * est jouée dans la CI, avec `VAULT_E2E_EXIGER=1`, en réutilisant le paquet témoin fabriqué une
 * seule fois avec E4 dans `.github/workflows/postgresql-instantane-puis-ecriture.yml`.
 */

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DOSSIER_WORKFLOWS = path.join(
  fileURLToPath(new URL("../../", import.meta.url)),
  ".github",
  "workflows",
);
const FICHIER_POSTGRESQL = path.join(DOSSIER_WORKFLOWS, "postgresql-instantane-puis-ecriture.yml");

/**
 * @param {string} texte
 * @returns {Map<string, string>} nom de chaque job (clé à deux espaces) -> texte de son bloc
 */
function decouperJobs(texte) {
  const lignes = texte.replaceAll("\r", "").split("\n");
  const blocs = new Map();
  let nom = null;
  for (const ligne of lignes.slice(lignes.indexOf("jobs:") + 1)) {
    const entete = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(ligne);
    if (entete) {
      nom = entete[1];
      blocs.set(nom, []);
    } else if (nom !== null) {
      blocs.get(nom).push(ligne);
    }
  }
  return new Map([...blocs].map(([cle, lignesDuJob]) => [cle, lignesDuJob.join("\n")]));
}

test("un workflow de la CI sélectionne tests/e2e/durabilite-postgresql.spec.mjs", async () => {
  const noms = (await readdir(DOSSIER_WORKFLOWS)).filter((n) => /\.ya?ml$/.test(n));
  const selectionneurs = [];
  for (const nom of noms) {
    const texte = await readFile(path.join(DOSSIER_WORKFLOWS, nom), "utf8");
    if (texte.includes("tests/e2e/durabilite-postgresql.spec.mjs")) selectionneurs.push(nom);
  }
  assert.deepEqual(
    selectionneurs,
    ["postgresql-instantane-puis-ecriture.yml"],
    "durabilite-postgresql.spec.mjs doit être sélectionné par postgresql-instantane-puis-ecriture.yml",
  );
});

test("paquet-temoin fabrique une seule fois le témoin PostgreSQL puis le partage à E2 et E4", async () => {
  const texte = await readFile(FICHIER_POSTGRESQL, "utf8");
  const blocs = decouperJobs(texte);

  const paquet = blocs.get("paquet-temoin");
  assert.ok(paquet, "un job paquet-temoin doit construire et partager le paquet témoin PostgreSQL");
  assert.match(paquet, /--source apps\/rails-new-postgresql --id rails-new-postgresql/);
  assert.match(paquet, /m\.application\?\.id !== "rails-new-postgresql"/);
  assert.match(paquet, /name:\s*paquet-postgresql-temoin/);
  assert.match(paquet, /name:\s*manifeste-postgresql-temoin/);

  for (const [nomJob, spec, rapport] of [
    [
      "epreuve-e4",
      "tests/e2e/postgresql-instantane-puis-ecriture.spec.mjs",
      "reports/e2e/postgresql-instantane-puis-ecriture.json",
    ],
    [
      "epreuve-e2",
      "tests/e2e/durabilite-postgresql.spec.mjs",
      "reports/e2e/durabilite-postgresql.json",
    ],
  ]) {
    const bloc = blocs.get(nomJob);
    assert.ok(bloc, `le job ${nomJob} doit exister`);
    assert.match(
      bloc,
      /^ {4}needs:\s*(\[?paquet-temoin\]?)\s*$/m,
      `${nomJob} doit dépendre de paquet-temoin`,
    );
    assert.doesNotMatch(bloc, /npm run app:paquet/, `${nomJob} ne doit pas reconstruire le paquet`);
    assert.match(bloc, /name:\s*paquet-postgresql-temoin/, `${nomJob} doit télécharger le paquet`);
    assert.match(
      bloc,
      /name:\s*manifeste-postgresql-temoin/,
      `${nomJob} doit télécharger le manifeste`,
    );
    assert.match(bloc, /VAULT_E2E_EXIGER:\s*"1"/, `${nomJob} doit exiger les préalables`);
    assert.ok(bloc.includes(spec), `${nomJob} doit lancer ${spec}`);
    assert.ok(bloc.includes(`test -f ${rapport}`), `${nomJob} doit vérifier ${rapport}`);
    assert.match(
      bloc,
      /!test-results\/e2e\/\*\*\/profil-navigateur\/\*\*/,
      `${nomJob} doit exclure le profil Chromium`,
    );
    const plafond = /^ {4}timeout-minutes:\s*(\d+)\s*$/m.exec(bloc);
    assert.ok(plafond, `${nomJob} doit borner sa durée`);
    if (nomJob === "epreuve-e4") {
      assert.ok(Number(plafond[1]) <= 30, `epreuve-e4 : timeout-minutes ${plafond[1]} > 30`);
    }
    if (nomJob === "epreuve-e2") {
      assert.ok(Number(plafond[1]) <= 60, `epreuve-e2 : timeout-minutes ${plafond[1]} > 60`);
    }
  }
});
