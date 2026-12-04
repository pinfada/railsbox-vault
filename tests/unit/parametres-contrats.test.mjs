import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { construirePaquet, validerPaquet } from "../../tools/paquet/contrat-du-paquet.mjs";
import {
  construireManifeste,
  validerManifeste,
  ARTEFACTS_ATTENDUS,
} from "../../tools/build-reference-image/manifest-contract.mjs";
import { descripteurApplicatif } from "../../tools/build-reference-image/manifest.mjs";
import { formeDuDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";

const parametres = [{ nom: "CLE_LOCALE", mode: "genere" }];
const empreinte = "a".repeat(64);
const servi = { name: "test.gz", compression: "gzip", byteSize: 1, sha256: empreinte };
const entrees = {
  application: { id: "test", version: "1.0.0", schema: "1" },
  image: { name: "app.ext4", byteSize: 4096, sha256: empreinte, servi },
  graine: { name: "graine.ext4", byteSize: 4096, sha256: empreinte, disqueOctets: 4096, servi },
  exigences: { ruby: "3.3", rails: "8", debianSuite: "bookworm" },
  secretKeyBase: { derivation: "coffre" },
  licence: "MIT",
  genereLe: "2026-11-30T00:00:00Z",
};
const lire = (chemin) => JSON.parse(readFileSync(new URL(chemin, import.meta.url), "utf8"));

test("la déclaration traverse paquet v2, manifeste v2 et descripteur v4 sous activation explicite", () => {
  assert.throws(() => construirePaquet({ ...entrees, parametres }), /paramètres/);
  const paquet = construirePaquet({ ...entrees, parametres, autoriserParametres: true });
  assert.equal(paquet.contractVersion, 2);
  assert.ok(validerPaquet(paquet).length > 0);
  assert.deepEqual(validerPaquet(paquet, { autoriserParametres: true }), []);
  const sources = lire("../../tools/build-reference-image/sources.json");
  const invariant = lire("../../apps/reference/vault-invariant.json");
  const artefacts = [...ARTEFACTS_ATTENDUS, paquet.image.name, paquet.graine.name].map((name) => ({
    name,
    role: "essai",
    byteSize: 4096,
    sha256: empreinte,
    license: "MIT",
    origin: "test",
  }));
  const entree = {
    sources,
    invariant,
    artefacts,
    paquet,
    rails: "8",
    environnement: {},
    genereLe: "2026-11-30T00:00:00Z",
  };
  assert.throws(() => construireManifeste(entree), /paramètres/);
  const manifeste = construireManifeste({ ...entree, autoriserParametres: true });
  assert.equal(manifeste.manifestVersion, 2);
  assert.ok(validerManifeste(manifeste).length > 0);
  assert.deepEqual(validerManifeste(manifeste, { autoriserParametres: true }), []);
  assert.throws(() => descripteurApplicatif(manifeste, "1.0.0"), /paramètres/);
  const descripteur = descripteurApplicatif(manifeste, "1.0.0", { autoriserParametres: true });
  assert.deepEqual(descripteur.parametres, parametres);
  assert.equal(descripteur.descripteurVersion, 4);
  assert.equal(formeDuDescripteur(descripteur).valide, false);
  assert.equal(formeDuDescripteur(descripteur, { autoriserParametres: true }).valide, true);
});

test("les anciens contrats ne peuvent dissimuler une déclaration dans un champ inconnu", () => {
  const ancien = construirePaquet(entrees);
  assert.ok(
    validerPaquet({ ...ancien, parametres }).some(({ code }) => code === "parametres-invalides"),
  );
  assert.throws(() => construireManifeste({ paquet: { ...ancien, parametres } }), /paramètres/);
});
