import { readFile } from "node:fs/promises";

import { expect, test } from "../support/test.mjs";
import { verifierBundleSigstore } from "../../src/coquille/verificateur-sigstore.mjs";

// La DISTRIBUTION SIGNÉE, EXÉCUTÉE dans le navigateur (#347, tranche 3 ; ADR 0059 § 9).
//
// Les épreuves Node (`tests/unit/coquille-verificateur-sigstore.test.mjs`) disent ce que `node:test`
// exécute. Le vérificateur vendu est un bundle ESM construit pour le NAVIGATEUR et pour un Worker : il
// n'a ni `node:crypto`, ni `process`, ni `require`. Ce qu'il fait SOUS la CSP stricte de la coquille
// (`script-src 'self' 'wasm-unsafe-eval'`, donc sans `eval`), dans un moteur réel, se mesure ici : le
// module vendu est importé de `/vendor/sigstore/`, la racine de confiance est lue de
// `/vendor/sigstore/trusted_root.json` par le chargeur de PRODUIT (`chargerLaRacine`), et la
// vérification porte sur de VRAIS bundles — des provenances npm émises par GitHub Actions et consignées
// dans Rekor (`tests/fixtures/sigstore/`) —, sans réseau externe ni horloge.
//
// Ce qu'elles ne mesurent PAS : le chemin POSITIF complet pour `pinfada/railsbox-vault` (aucun bundle
// réel n'est signé par `publication.yml`, tranche 4), ni Firefox et WebKit (ADR 0059).

const DOSSIER = new URL("../fixtures/sigstore/", import.meta.url);
const lireBundle = async (nom) => JSON.parse(await readFile(new URL(nom, DOSSIER), "utf8"));
const lireOctets = async (nom) => (await readFile(new URL(nom, DOSSIER))).toString("base64");

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("le module vendu et la racine, lus de l'origine, vérifient un vrai bundle : même verdict que Node", async ({
  page,
}) => {
  const bundle = await lireBundle("semver-7.7.3.sigstore.json");
  const racine = JSON.parse(
    await readFile(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url), "utf8"),
  );
  const attendu = await verifierBundleSigstore({ bundle, racine });
  expect(attendu.ok, "le verdict de Node sert de référence").toBe(true);

  const rendu = await page.evaluate(async (bundleRecu) => {
    const { chargerLaRacine } = await import("/src/coquille/distribution-du-demarrage.mjs");
    const { verifierBundleSigstore: verifier } =
      await import("/src/coquille/verificateur-sigstore.mjs");
    const r = await verifier({ bundle: bundleRecu, racine: await chargerLaRacine() });
    return { ok: r.ok, certificat: r.certificat ?? null, sujets: r.sujets ?? null };
  }, bundle);
  expect(rendu.ok).toBe(true);
  expect(rendu.certificat).toEqual(JSON.parse(JSON.stringify(attendu.certificat)));
  expect(rendu.sujets).toEqual(JSON.parse(JSON.stringify(attendu.sujets)));
  expect(rendu.certificat.urlDepot).toBe("https://github.com/npm/node-semver");
});

test("verifierDistributionSignee dans le navigateur : crypto et sujet passent, l'identité attendue est refusée avec sa raison", async ({
  page,
}) => {
  const rendu = await page.evaluate(
    async ({ bundle, tgz }) => {
      const { chargerLaRacine } = await import("/src/coquille/distribution-du-demarrage.mjs");
      const { verifierDistributionSignee } = await import("/src/coquille/distribution-signee.mjs");
      const { IDENTITE_REFERENCE } = await import("/src/coquille/identite-editeur.mjs");
      const r = await verifierDistributionSignee({
        bundle,
        octets: Uint8Array.from(atob(tgz), (c) => c.charCodeAt(0)),
        racine: await chargerLaRacine(),
        epinglage: IDENTITE_REFERENCE,
        tag: "v7.7.3",
      });
      return { ok: r.ok, code: r.code, raison: r.raison };
    },
    {
      bundle: await lireBundle("semver-7.7.3.sigstore.json"),
      tgz: await lireOctets("semver-7.7.3.tgz"),
    },
  );
  // La cryptographie (chaîne Fulcio, SCT, SET Rekor, DSSE) ET la liaison du sujet ont passé : c'est le
  // DÉPÔT qui est refusé, pas la signature.
  expect(rendu).toEqual({
    ok: false,
    code: "VAULT_COQUILLE_EDITEUR_INATTENDU",
    raison: "urlDepot",
  });
});

test("dans le navigateur : un octet modifié dans le descripteur reçu, et le sujet n'est plus celui signé", async ({
  page,
}) => {
  const rendu = await page.evaluate(
    async ({ bundle, tgz }) => {
      const { chargerLaRacine } = await import("/src/coquille/distribution-du-demarrage.mjs");
      const { verifierDistributionSignee } = await import("/src/coquille/distribution-signee.mjs");
      const { IDENTITE_REFERENCE } = await import("/src/coquille/identite-editeur.mjs");
      const recus = Uint8Array.from(atob(tgz), (c) => c.charCodeAt(0));
      recus[0] ^= 1;
      const r = await verifierDistributionSignee({
        bundle,
        octets: recus,
        racine: await chargerLaRacine(),
        epinglage: IDENTITE_REFERENCE,
        tag: "v7.7.3",
      });
      return { code: r.code, raison: r.raison };
    },
    {
      bundle: await lireBundle("semver-7.7.3.sigstore.json"),
      tgz: await lireOctets("semver-7.7.3.tgz"),
    },
  );
  expect(rendu).toEqual({
    code: "VAULT_COQUILLE_DISTRIBUTION_NON_SIGNEE",
    raison: "sujet-absent",
  });
});

test("dans le navigateur : une signature DSSE altérée est refusée, sans exception", async ({
  page,
}) => {
  const bundle = await lireBundle("semver-7.7.3.sigstore.json");
  const signature = bundle.dsseEnvelope.signatures[0];
  const brut = Buffer.from(signature.sig, "base64");
  brut[brut.length - 1] ^= 1;
  signature.sig = brut.toString("base64");
  const rendu = await page.evaluate(async (bundleAltere) => {
    const { chargerLaRacine } = await import("/src/coquille/distribution-du-demarrage.mjs");
    const { verifierBundleSigstore: verifier } =
      await import("/src/coquille/verificateur-sigstore.mjs");
    const r = await verifier({ bundle: bundleAltere, racine: await chargerLaRacine() });
    return { ok: r.ok, code: r.code };
  }, bundle);
  expect(rendu).toEqual({ ok: false, code: "VAULT_COQUILLE_DISTRIBUTION_NON_SIGNEE" });
});

test("dans le navigateur : une racine sans autorité de certification rend RACINE_DE_CONFIANCE_DEPASSEE", async ({
  page,
}) => {
  const rendu = await page.evaluate(
    async (bundle) => {
      const { chargerLaRacine } = await import("/src/coquille/distribution-du-demarrage.mjs");
      const { verifierBundleSigstore: verifier } =
        await import("/src/coquille/verificateur-sigstore.mjs");
      const racine = await chargerLaRacine();
      const r = await verifier({ bundle, racine: { ...racine, certificateAuthorities: [] } });
      return { ok: r.ok, code: r.code };
    },
    await lireBundle("semver-7.7.3.sigstore.json"),
  );
  expect(rendu).toEqual({ ok: false, code: "VAULT_COQUILLE_RACINE_DE_CONFIANCE_DEPASSEE" });
});

test("dans un Worker de module, sans `Buffer` global : le même vérificateur vendu rend le même verdict", async ({
  page,
}) => {
  const rendu = await page.evaluate(
    ({ bundle, tgz }) =>
      new Promise((resoudre, rejeter) => {
        const worker = new Worker("/epreuve-distribution-worker.mjs", { type: "module" });
        worker.onmessage = ({ data }) => {
          worker.terminate();
          resoudre(data);
        };
        worker.onerror = (evenement) => {
          worker.terminate();
          rejeter(new Error(evenement.message || "erreur du Worker"));
        };
        worker.postMessage({ bundle, tgz });
      }),
    {
      bundle: await lireBundle("semver-7.7.3.sigstore.json"),
      tgz: await lireOctets("semver-7.7.3.tgz"),
    },
  );
  expect(rendu).toEqual({
    code: "VAULT_COQUILLE_EDITEUR_INATTENDU",
    raison: "urlDepot",
    sansBufferGlobal: true,
  });
});
