import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { installerOuTraduireLeRefus } from "../../src/coquille/application-de-reference.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";

function lancerLesDeux(terminerInstallation) {
  const demande = Promise.withResolvers();
  const prechargement = Promise.withResolvers();
  const ordre = [];
  const installation = installerOuTraduireLeRefus(
    { precharger: true },
    {
      installer: async ({ ouvrir }) => {
        await ouvrir();
        return terminerInstallation.promise;
      },
      ouvrir: async () => ordre.push("ouverture"),
      preparerRuntime: async (_descripteur, signal) => {
        ordre.push("préchargement");
        signal.addEventListener("abort", () => ordre.push("annulation"), { once: true });
        demande.resolve(signal);
        return prechargement.promise;
      },
    },
  );
  return { installation, demande, prechargement, ordre };
}

for (const refuse of [false, true]) {
  test(`l'${refuse ? "installation refusée" : "échec d'installation"} garde son résultat quand le préchargement échoue`, async (t) => {
    const nonGeres = [];
    const relever = (erreur) => nonGeres.push(erreur);
    process.on("unhandledRejection", relever);
    t.after(() => process.off("unhandledRejection", relever));
    const fin = Promise.withResolvers();
    const { demande, installation, prechargement, ordre } = lancerLesDeux(fin);
    const signal = await demande.promise;
    assert.deepEqual(ordre, ["préchargement", "ouverture"]);
    assert.equal(signal.aborted, false);
    if (!refuse) {
      prechargement.reject(new Error("échec réseau pendant l'installation"));
      await setImmediate();
    }

    const erreur = Object.assign(
      new Error("erreur d'installation"),
      refuse
        ? {
            code: C.volumeApplicatifSansManifeste,
            installationInterrompue: true,
            motifDeLaSignature: "signature d'épreuve",
          }
        : {},
    );
    fin.reject(erreur);
    if (refuse) {
      assert.deepEqual(await installation, {
        demarree: false,
        motif: erreur.message,
        code: erreur.code,
        installationInterrompue: true,
        motifDeLaSignature: erreur.motifDeLaSignature,
      });
    } else {
      await assert.rejects(installation, (rejet) => rejet === erreur);
    }

    assert.equal(signal.aborted, true);
    if (refuse) prechargement.reject(new Error("échec réseau tardif"));
    await setImmediate();
    assert.deepEqual(nonGeres, []);
  });
}

test("au succès, l'annulation précède le retour même si le préchargement ne répond pas", async () => {
  const fin = Promise.withResolvers();
  const { installation, demande, prechargement, ordre } = lancerLesDeux(fin);
  const signal = await demande.promise;
  assert.equal(signal.aborted, false);
  const resultat = { installee: true };
  ordre.push("installation réussie");
  fin.resolve(resultat);
  try {
    const rendu = await Promise.race([
      installation.then((valeur) => {
        ordre.push("retour de l'installation");
        return valeur;
      }),
      setImmediate().then(() => assert.fail("le retour attend encore le préchargement")),
    ]);
    assert.equal(rendu, resultat);
    assert.deepEqual(ordre, [
      "préchargement",
      "ouverture",
      "installation réussie",
      "annulation",
      "retour de l'installation",
    ]);
  } finally {
    prechargement.resolve();
  }
});
