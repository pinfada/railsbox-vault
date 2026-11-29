import assert from "node:assert/strict";
import test from "node:test";
import {
  formeDuDescripteur,
  lireLeDescripteur,
} from "../../src/coquille/descripteur-applicatif.mjs";
import { formeDuDescripteurExperimental } from "../../src/coquille/descripteur-experimental.mjs";
import {
  construireDescripteurExperimental,
  descripteurDuPaquetExperimental,
  descripteurDuPaquetStandard,
} from "../../tools/paquet/descripteur-experimental.mjs";
import { construirePaquet } from "../../tools/paquet/contrat-du-paquet.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

test("le contrat multi-bases contient les noms publics et est lu avec les mêmes contrôles", () => {
  const base = descripteurDEpreuve();
  const declaration = {
    schemas: { primary: base.application.schema, cache: "1" },
    empreinteInventaire: "a".repeat(64),
    variables: ["APP_PASSWORD"],
  };
  const desc = construireDescripteurExperimental(base, declaration);
  assert.equal(formeDuDescripteurExperimental(desc).valide, true);
  assert.equal(formeDuDescripteur(desc).valide, true);
  assert.deepEqual(desc.application.variables, ["APP_PASSWORD"]);
  assert.equal(JSON.stringify(desc).includes("valeur-secrete"), false);
});

test("le lecteur servi accepte un contrat multi-bases complet et refuse une déclaration absente", async () => {
  const base = descripteurDEpreuve();
  const desc = construireDescripteurExperimental(base, {
    schemas: { primary: base.application.schema, cache: "1" },
    empreinteInventaire: "a".repeat(64),
    variables: [],
  });
  const reponse = (valeur) => async () => new Response(JSON.stringify(valeur), { status: 200 });
  const lu = await lireLeDescripteur({ recuperer: reponse(desc) });
  assert.equal(lu.present, true);
  assert.deepEqual(lu.descripteur.application.schemas, desc.application.schemas);
  const invalide = { ...desc, application: { ...desc.application, empreinteInventaire: null } };
  const refuse = await lireLeDescripteur({ recuperer: reponse(invalide) });
  assert.equal(refuse.present, false);
  assert.match(refuse.motif, /déclaration applicative/);
});

test("la déclaration expérimentale ne contourne pas les gardes existantes", () => {
  const base = descripteurDEpreuve();
  const declaration = {
    schemas: { primary: base.application.schema, cache: "1" },
    empreinteInventaire: "a".repeat(64),
    variables: ["APP_PASSWORD"],
  };
  const desc = construireDescripteurExperimental(base, declaration);
  assert.equal(
    formeDuDescripteurExperimental({ ...desc, boot: { ...desc.boot, empreintes: undefined } })
      .valide,
    false,
  );
  assert.equal(
    formeDuDescripteurExperimental({
      ...desc,
      application: { ...desc.application, variables: ["RUBYOPT"] },
    }).valide,
    false,
  );
  assert.equal(
    formeDuDescripteurExperimental({
      ...desc,
      application: { ...desc.application, schemas: { primary: "0" } },
    }).valide,
    false,
  );
});

test("refuse un précédent dont une base secondaire est plus récente ou supprimée", () => {
  const base = descripteurDEpreuve();
  const desc = construireDescripteurExperimental(base, {
    schemas: { primary: base.application.schema, cache: "1" },
    empreinteInventaire: "a".repeat(64),
    variables: [],
  });
  const precedent = {
    application: {
      ...desc.application,
      version: "0.9.0",
      schemas: { ...desc.application.schemas, cache: "2" },
    },
    paquet: desc.paquet,
  };
  assert.equal(formeDuDescripteurExperimental({ ...desc, precedent }).valide, false);
  assert.match(formeDuDescripteur({ ...desc, precedent }).motif, /mise à jour.*indisponible/);
  precedent.application.schemas = { ...desc.application.schemas, autre: "0" };
  assert.equal(formeDuDescripteurExperimental({ ...desc, precedent }).valide, false);
});

test("assemble les images et l'inventaire du paquet sans accepter une mise à jour", () => {
  const runtime = descripteurDEpreuve();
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
      variables: ["APP_PASSWORD"],
      empreinteInventaire: "a".repeat(64),
    },
  };
  const descripteur = descripteurDuPaquetExperimental(runtime, paquet);
  assert.equal(formeDuDescripteurExperimental(descripteur).valide, true);
  assert.equal(descripteur.paquet.nom, "app.ext4.gz");
  assert.deepEqual(descripteur.application.schemas, paquet.experimental.declaration.schemas);
  const standard = { ...paquet };
  delete standard.experimental;
  const standardLu = descripteurDuPaquetStandard(runtime, standard);
  assert.equal(standardLu.descripteurVersion, 3);
  assert.equal(formeDuDescripteur(standardLu).valide, true);
  assert.equal(standardLu.paquet.nom, "app.ext4.gz");
  assert.throws(() => descripteurDuPaquetStandard(runtime, paquet), /standard invalide/);
  assert.throws(
    () => descripteurDuPaquetExperimental({ ...runtime, precedent: {} }, paquet),
    /mises à jour/,
  );
  assert.throws(
    () =>
      descripteurDuPaquetExperimental(runtime, {
        ...paquet,
        experimental: {
          ...paquet.experimental,
          declaration: { ...paquet.experimental.declaration, schema: "1" },
        },
      }),
    /Schéma/,
  );
  assert.throws(
    () => descripteurDuPaquetExperimental(runtime, { ...paquet, experimental: { version: 2 } }),
    /Contrat/,
  );
});
