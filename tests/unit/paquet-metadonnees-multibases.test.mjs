import assert from "node:assert/strict";
import test from "node:test";
import {
  lireMetadonneesMultibases,
  verifierMetadonneesMultibases,
} from "../../tools/paquet/metadonnees-multibases.mjs";
import { fabriquerLePaquet } from "../../tools/paquet/fabriquer-paquet.mjs";

const inventaire = {
  schemas: { primary: "2", cache: "1" },
  migrations: { primary: ["1", "2"], cache: ["1"] },
};
const sortie = (valeur) => () => ({ status: 0, stdout: JSON.stringify(valeur) });

test("lit les métadonnées de l'image dans un conteneur isolé et calcule l'empreinte", async () => {
  let argumentsDocker;
  const declaration = await lireMetadonneesMultibases("sha256:" + "a".repeat(64), {
    executer: (commande, args, options) => {
      argumentsDocker = { commande, args, options };
      return sortie({ inventaire, variables: ["APP_PASSWORD"] })();
    },
  });
  assert.deepEqual(declaration.schemas, inventaire.schemas);
  assert.deepEqual(declaration.variables, ["APP_PASSWORD"]);
  assert.match(declaration.empreinteInventaire, /^[a-f0-9]{64}$/);
  assert.equal(argumentsDocker.commande, "docker");
  assert.ok(argumentsDocker.args.includes("--read-only"));
  assert.ok(argumentsDocker.args.includes("--network"));
  assert.equal(argumentsDocker.args[argumentsDocker.args.indexOf("--network") + 1], "none");
  assert.equal(argumentsDocker.options.maxBuffer, 16 * 1024 * 1024);
});

test("l'image correspond exactement aux bases et paramètres demandés", async () => {
  const declaration = await lireMetadonneesMultibases("app:test", {
    executer: sortie({ inventaire, variables: ["APP_PASSWORD"] }),
  });
  const attentes = { schema: "2", bases: ["cache"], variables: ["APP_PASSWORD"] };
  assert.doesNotThrow(() => verifierMetadonneesMultibases(declaration, attentes));
  for (const modification of [
    { schema: "1" },
    { bases: [] },
    { bases: ["cache", "queue"] },
    { variables: [] },
  ])
    assert.throws(
      () => verifierMetadonneesMultibases(declaration, { ...attentes, ...modification }),
      /ne correspond pas/,
    );
});

test("refuse une image, un inventaire ou des noms de paramètres incohérents", async () => {
  await assert.rejects(lireMetadonneesMultibases("--privileged"), /Identifiant/);
  await assert.rejects(
    lireMetadonneesMultibases("app:test", { executer: () => ({ status: 1, stderr: "secret" }) }),
    /illisibles/,
  );
  await assert.rejects(
    lireMetadonneesMultibases("app:test", { executer: () => ({ status: 0, stdout: "{" }) }),
    /malformées/,
  );
  await assert.rejects(
    lireMetadonneesMultibases("app:test", {
      executer: sortie({
        inventaire: { ...inventaire, migrations: { primary: ["1"], cache: ["1"] } },
        variables: [],
      }),
    }),
    /Schéma incohérent/,
  );
  await assert.rejects(
    lireMetadonneesMultibases("app:test", {
      executer: sortie({ inventaire, variables: ["RUBYOPT"] }),
    }),
    /Déclaration/,
  );
  await assert.rejects(
    lireMetadonneesMultibases("app:test", {
      executer: sortie({ inventaire, variables: ["APP_PASSWORD", "APP_PASSWORD"] }),
    }),
    /Déclaration/,
  );
});

test("la fabrication expérimentale ne lance aucun geste de rétention", async () => {
  await assert.rejects(
    fabriquerLePaquet(["--retirer-precedent"], { experimentalMultibases: true }),
    /rétention.*expérimental/,
  );
});
