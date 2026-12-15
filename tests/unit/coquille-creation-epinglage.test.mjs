/**
 * Épinglage à la création du coffre (#347, tranche 4 ; ADR 0059 §§ 2, 5, 6).
 *
 * Preuve unitaire de :
 *  1. la vérification Sigstore AVANT création depuis `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]`
 *     (y compris sans `&tag` via `latest.json`), extraction d'`idDepot` (OID 1.15) du certificat vérifié ;
 *  2. le scellement d'`epinglage.scelle` à la création avec l'identité exacte et le plancher initial ;
 *  3. le refus fermé de tout défaut (lien invalide, bundle absent, sujet absent, racine dépassée,
 *     éditeur/tag/workflow inattendu, échec d'écriture) sans jamais créer d'épinglage ;
 *  4. la rétrocompatibilité 100 % des coffres locaux/catalogue sans épinglage ;
 *  5. les textes de l'identité vérifiée (dépôt, `idDepot`, étiquette, workflow, mention TOFU) ;
 *  6. l'application du `&tag=` demandé et la reprise d'un coffre déjà épinglé sans fragment dans l'URL.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CHAMP_DISTRIBUTION_CREATION,
  distributionCreationDuMessage,
  relireLaDistributionDeCreation,
  resumeDeCreationPublie,
  scellerEpinglageDeCreation,
  textesApplicationIndisponible,
  textesEditeurVerifie,
  verifierDistributionPourCreation,
} from "../../src/coquille/creation-epinglage.mjs";
import { sansCapacite } from "../../src/coquille/contrat-de-messages.mjs";
import {
  appliquerLaDistribution,
  lireLEtatDEpinglage,
  rangerLEpinglage,
} from "../../src/coquille/distribution-du-demarrage.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { lireLeDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";
import {
  constaterPourLaPage,
  lireEtPreparer,
  lireLeDescripteurVerifie,
} from "../../src/coquille/preparation-du-demarrage.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { verifierBundleSigstore } from "../../src/coquille/verificateur-sigstore.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const RACINE = Object.freeze({ racine: "factice" });
const BUNDLE = Object.freeze({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" });
const cleDeVolume = async () => new Uint8Array(32).fill(5);
const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

function reponseJson(corps, status = 200) {
  const texte = typeof corps === "string" ? corps : JSON.stringify(corps);
  return new Response(texte, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function descripteurRelais(depot, { version = "1.4.0", plancher } = {}) {
  const base = descripteurDEpreuve();
  const d = {
    ...base,
    application: { ...base.application, id: "appli-tierce", version },
    prefixeDesArtefacts: `/distributions/github.com/${depot}/`,
  };
  if (plancher !== undefined) d.plancher = plancher;
  return d;
}

function certificatPour(
  depot,
  tag,
  { idDepot = "424242", workflow = WORKFLOW_APPLICATION_TIERCE, ...surcharges } = {},
) {
  const url = `https://github.com/${depot}`;
  const ref = `refs/tags/${tag}`;
  const uri = `${url}/${workflow}@${ref}`;
  return {
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
    urlDepot: url,
    idDepot,
    reference: ref,
    san: uri,
    buildSignerUri: uri,
    ...surcharges,
  };
}

function magasinVide() {
  const primitives = primitivesEnMemoire();
  return { primitives, magasin: creerMagasinDArtefacts({ primitives }) };
}

async function creationPourRelecture() {
  const fragment = "#ouvrir=github.com/acme/appli";
  const { magasin } = magasinVide();
  const corps = JSON.stringify(descripteurRelais("acme/appli"));
  const reponses = {
    "latest.json": { tag: "v1.4.0" },
    "application.json": corps,
    "application.json.sigstore.json": BUNDLE,
  };
  const verifierBundle = async () => ({
    ok: true,
    certificat: certificatPour("acme/appli", "v1.4.0"),
    sujets: [{ digest: { sha256: sha256(corps) } }],
  });
  const creation = await verifierDistributionPourCreation({
    fragment,
    recuperer: async (url) => reponseJson(reponses[url.split("/").at(-1)]),
    racine: RACINE,
    verifierBundle,
  });
  await scellerEpinglageDeCreation({ creation, magasin, cleDeVolume });
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  return { fragment, magasin, creation, etat, verifierBundle };
}

test("les octets de la création restent soumis à l'épinglage scellé et sont consommés au boot", async () => {
  const { fragment, magasin, creation, verifierBundle } = await creationPourRelecture();
  const entrees = {
    fragment,
    magasin,
    cleDeVolume,
    reutiliserCreation: true,
    lire: () => assert.fail("le relais doit être relu après le premier boot seulement"),
    distribution: { racine: RACINE, verifierBundle },
  };
  const constat = await lireLeDescripteurVerifie(entrees);
  assert.equal(constat.lu.tag, "v1.4.0");
  const refuse = await lireLeDescripteurVerifie({
    ...entrees,
    distribution: {
      racine: RACINE,
      verifierBundle: async () => ({ ok: false, code: C.distributionNonSignee }),
    },
  });
  assert.equal(refuse.refus, C.distributionNonSignee);
  // Un plancher relevé après la création prévaut aussi sur les octets déjà vérifiés.
  await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: creation.epinglage,
    plancherSigne: "1.5.0",
  });
  assert.equal(
    (await lireLeDescripteurVerifie({ ...entrees, persister: true })).refus,
    C.applicationAnterieure,
  );
  const relu = await lireLeDescripteurVerifie({
    ...entrees,
    lire: () => ({ present: false, motif: "relecture réseau" }),
  });
  assert.equal(relu.lu.motif, "relecture réseau");
});

test("la relecture exige le même fragment, la date du scellement et le dépôt épinglé", async () => {
  const { fragment, etat } = await creationPourRelecture();
  const entrees = { fragment, etat, consommer: false };
  assert.equal(relireLaDistributionDeCreation(entrees)?.tag, "v1.4.0");
  assert.equal(
    relireLaDistributionDeCreation({
      ...entrees,
      fragment: `${fragment}&tag=v1.4.0`,
    }),
    undefined,
  );
  assert.equal(
    relireLaDistributionDeCreation({
      ...entrees,
      etat: { ...etat, epingleLe: etat.epingleLe + 1 },
    }),
    undefined,
  );
  assert.equal(
    relireLaDistributionDeCreation({
      ...entrees,
      etat: { ...etat, epinglage: { ...etat.epinglage, depot: "acme/autre" } },
    }),
    undefined,
  );
  assert.equal(relireLaDistributionDeCreation(entrees)?.tag, "v1.4.0");
});

test("la lecture de création expire à 60 secondes", async (t) => {
  let temps = 0;
  t.mock.method(performance, "now", () => temps);
  const { fragment, etat } = await creationPourRelecture();
  const entrees = { fragment, etat, consommer: false };
  temps = 59_999;
  assert.equal(relireLaDistributionDeCreation(entrees)?.tag, "v1.4.0");
  temps = 60_000;
  assert.equal(relireLaDistributionDeCreation(entrees), undefined);
});

// --- 1. Rétrocompatibilité sans lien de distribution ---------------------------------------------

test("sans lien de distribution (vide ou catalogue #368) : aucune vérification, aucun épinglage scellé", async () => {
  for (const fragment of ["", "#section", "#ouvrir=ma-demo"]) {
    const creation = await verifierDistributionPourCreation({
      fragment,
      recuperer: () => assert.fail("aucune requête réseau attendue"),
      racine: () => assert.fail("aucun chargement de racine attendu"),
      verifierBundle: () => assert.fail("aucune vérification Sigstore attendue"),
    });
    assert.deepEqual(creation, { present: false });
    const { magasin, primitives } = magasinVide();
    const scelle = await scellerEpinglageDeCreation({ creation, magasin, cleDeVolume });
    assert.deepEqual(scelle, { scelle: false });
    assert.equal(primitives.ecritures.length, 0);
  }
});

// --- 2. Vérification & scellement à la création (avec &tag et via latest.json) -------------------

test("création depuis `#ouvrir=github.com/acme/appli&tag=v1.4.0` : vérifie Sigstore et scelle `epinglage.scelle` avec `idDepot` et plancher initial", async () => {
  const descripteur = descripteurRelais("acme/appli", { version: "1.4.0", plancher: "1.2.0" });
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const recuperer = async (chemin) => {
    if (chemin === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, 404);
  };
  const creation = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.4.0", { idDepot: "789012" }),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
  });
  assert.equal(creation.present, true);
  assert.equal(creation.ok, true);
  assert.deepEqual(creation.epinglage, {
    depot: "acme/appli",
    idDepot: "789012",
    workflow: WORKFLOW_APPLICATION_TIERCE,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  });
  assert.equal(creation.tag, "v1.4.0");
  assert.equal(creation.version, "1.4.0");
  assert.equal(creation.plancherSigne, "1.2.0");
  assert.equal(creation.viaLatest, false);

  // Scellement dans le magasin puis relecture vérifiée.
  const { magasin } = magasinVide();
  const scelle = await scellerEpinglageDeCreation({
    creation,
    magasin,
    cleDeVolume,
    maintenant: () => 5555,
  });
  assert.equal(scelle.scelle, true);
  const relu = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.deepEqual(relu.epinglage, creation.epinglage);
  assert.equal(relu.plancherSigne, "1.2.0");
  assert.equal(relu.epingleLe, 5555);
});

test("création sans `&tag` lit `latest.json` puis vérifie le certificat contre l'étiquette résolue", async () => {
  const descripteur = descripteurRelais("acme/appli", { version: "2.0.0" });
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const recuperer = async (chemin) => {
    if (chemin === "/distributions/github.com/acme/appli/latest.json") {
      return reponseJson({ tag: "v2.0.0" });
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, 404);
  };
  const creation = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli",
    recuperer,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v2.0.0", { idDepot: "333444" }),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
  });
  assert.equal(creation.ok, true);
  assert.equal(creation.viaLatest, true);
  assert.equal(creation.tag, "v2.0.0");
  assert.equal(creation.epinglage.idDepot, "333444");
  assert.equal(creation.plancherSigne, null);
});

// --- 3. Refus fermés à la création ---------------------------------------------------------------

test("tous les refus à la création renvoient le code typé et interdisent le scellement", async () => {
  const descripteur = descripteurRelais("acme/appli", { version: "1.4.0" });
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const routesValides = async (chemin) => {
    if (chemin === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, 404);
  };

  // Lien invalide : aucune requête réseau, aucun écho.
  const lienInvalide = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&secret=piege",
    recuperer: () => assert.fail("pas de réseau"),
    racine: RACINE,
    verifierBundle: () => assert.fail("pas de vérif"),
  });
  assert.equal(lienInvalide.ok, false);
  assert.equal(lienInvalide.code, C.distributionNonSignee);
  assert.equal(lienInvalide.raison, "lien-invalide");

  // Bundle absent.
  const sansBundle = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: async (chemin) =>
      chemin.endsWith("application.json") ? reponseJson(descripteur) : reponseJson({}, 404),
    racine: RACINE,
    verifierBundle: () => assert.fail("pas de vérif"),
  });
  assert.equal(sansBundle.ok, false);
  assert.equal(sansBundle.code, C.distributionNonSignee);
  assert.equal(sansBundle.raison, "bundle-absent");

  // Racine illisible.
  const racineCassee = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: routesValides,
    racine: async () => {
      throw new Error("indisponible");
    },
    verifierBundle: () => assert.fail("pas de vérif"),
  });
  assert.equal(racineCassee.ok, false);
  assert.equal(racineCassee.code, C.distributionNonSignee);
  assert.equal(racineCassee.raison, "racine-illisible");

  // Racine dépassée propagée.
  const racineDepassee = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: routesValides,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: false,
      code: C.racineDeConfianceDepassee,
      raison: "ac-inconnue",
    }),
  });
  assert.equal(racineDepassee.ok, false);
  assert.equal(racineDepassee.code, C.racineDeConfianceDepassee);

  // Sujet absent (octets altérés).
  const sujetAbsent = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: routesValides,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.4.0"),
      sujets: [{ nom: "application.json", digest: { sha256: "0".repeat(64) } }],
    }),
  });
  assert.equal(sujetAbsent.ok, false);
  assert.equal(sujetAbsent.code, C.distributionNonSignee);
  assert.equal(sujetAbsent.raison, "sujet-absent");

  // `idDepot` OID 1.15 absent ou invalide.
  const sansIdDepot = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: routesValides,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.4.0", { idDepot: null }),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
  });
  assert.equal(sansIdDepot.ok, false);
  assert.equal(sansIdDepot.code, C.editeurInattendu);
  assert.equal(sansIdDepot.raison, "idDepot");

  // Autre workflow ou autre dépôt dans le certificat.
  const mauvaisWorkflow = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: routesValides,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.4.0", {
        workflow: ".github/workflows/autre.yml",
      }),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
  });
  assert.equal(mauvaisWorkflow.ok, false);
  assert.equal(mauvaisWorkflow.code, C.editeurInattendu);

  // Version du descripteur différente du tag demandé.
  const mauvaisTag = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.5.0",
    recuperer: routesValides,
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.5.0"),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
  });
  assert.equal(mauvaisTag.ok, false);
  assert.equal(mauvaisTag.code, C.editeurInattendu);
  assert.equal(mauvaisTag.raison, "version-tag");

  // Auto-révoquée (`plancher > version`).
  const autoRevoqueeDesc = descripteurRelais("acme/appli", { version: "1.4.0", plancher: "1.5.0" });
  const autoOctets = new TextEncoder().encode(JSON.stringify(autoRevoqueeDesc));
  const autoRevoquee = await verifierDistributionPourCreation({
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    recuperer: async (chemin) =>
      chemin.endsWith("application.json") ? reponseJson(autoRevoqueeDesc) : reponseJson(BUNDLE),
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.4.0"),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(autoOctets) } }],
    }),
  });
  assert.equal(autoRevoquee.ok, false);
  assert.equal(autoRevoquee.code, C.applicationAnterieure);

  // `scellerEpinglageDeCreation` refuse de sceller un échec ou une écriture manquée.
  const { magasin, primitives } = magasinVide();
  await assert.rejects(
    scellerEpinglageDeCreation({ creation: mauvaisWorkflow, magasin, cleDeVolume }),
    { code: C.editeurInattendu },
  );
  assert.equal(primitives.ecritures.length, 0);

  const valide = {
    present: true,
    ok: true,
    epinglage: {
      depot: "acme/appli",
      idDepot: "789012",
      workflow: WORKFLOW_APPLICATION_TIERCE,
      emetteur: EMETTEUR_GITHUB_ACTIONS,
      runner: RUNNER_GITHUB_HEBERGE,
    },
    plancherSigne: null,
  };
  await assert.rejects(
    scellerEpinglageDeCreation({
      creation: valide,
      magasin: { ...magasin, ecrireLEpinglageScelle: async () => false },
      cleDeVolume,
    }),
    { code: C.gesteRompu, message: /écriture locale/i },
  );
});

// --- 4. Projection canal privilégié & textes affichés (ADR 0059 §§ 2, 5) -------------------------

test("le dépôt de référence exige son identifiant numérique connu dès la création", async () => {
  const { depot, workflow, idDepot } = IDENTITE_REFERENCE;
  const tag = "v1.4.0";
  const corps = JSON.stringify(descripteurRelais(depot));
  for (const idCertifie of [idDepot, "424242"]) {
    const creation = await verifierDistributionPourCreation({
      fragment: `#ouvrir=github.com/${depot}&tag=${tag}`,
      recuperer: async (chemin) =>
        chemin.endsWith(".sigstore.json") ? reponseJson(BUNDLE) : reponseJson(corps),
      racine: RACINE,
      verifierBundle: async () => ({
        ok: true,
        certificat: certificatPour(depot, tag, { workflow, idDepot: idCertifie }),
        sujets: [{ nom: "application.json", digest: { sha256: sha256(corps) } }],
      }),
    });
    assert.equal(creation.ok, idCertifie === idDepot);
    if (idCertifie !== idDepot) assert.equal(creation.code, C.editeurInattendu);
  }
});

test("projection du résumé de création passe `sansCapacite` et les textes exposent dépôt, n°, tag, workflow et origine", () => {
  const resume = resumeDeCreationPublie({
    present: true,
    ok: true,
    epinglage: {
      depot: "acme/appli",
      idDepot: "789012",
      workflow: WORKFLOW_APPLICATION_TIERCE,
      emetteur: EMETTEUR_GITHUB_ACTIONS,
      runner: RUNNER_GITHUB_HEBERGE,
    },
    tag: "v1.4.0",
    version: "1.4.0",
    plancherSigne: "1.2.0",
    viaLatest: false,
  });
  assert.doesNotThrow(() => sansCapacite(resume));
  assert.deepEqual(
    distributionCreationDuMessage({ [CHAMP_DISTRIBUTION_CREATION]: resume }),
    resume,
  );
  assert.equal(distributionCreationDuMessage({}), null);
  assert.equal(
    distributionCreationDuMessage({ [CHAMP_DISTRIBUTION_CREATION]: { ok: "oui" } }),
    null,
  );
  assert.equal(
    distributionCreationDuMessage({
      [CHAMP_DISTRIBUTION_CREATION]: { ...resume, idDepot: "pas-un-nombre" },
    }),
    null,
  );
  const refusResume = resumeDeCreationPublie({
    present: true,
    ok: false,
    code: C.editeurInattendu,
    depot: "pinfada/sharemybag",
    raison: "descripteur-indisponible",
  });
  assert.deepEqual(distributionCreationDuMessage({ [CHAMP_DISTRIBUTION_CREATION]: refusResume }), {
    ok: false,
    code: C.editeurInattendu,
    raison: "indisponible",
    depot: "pinfada/sharemybag",
  });
  const refusLienInvalide = resumeDeCreationPublie({
    present: true,
    ok: false,
    code: C.distributionNonSignee,
    raison: "lien-invalide",
    depot: "pas..valide/secret123",
  });
  assert.deepEqual(
    distributionCreationDuMessage({ [CHAMP_DISTRIBUTION_CREATION]: refusLienInvalide }),
    { ok: false, code: C.distributionNonSignee, raison: "lien-invalide" },
  );
  assert.equal(resumeDeCreationPublie({ present: false }), null);

  const indispo = textesApplicationIndisponible({
    depot: "pinfada/sharemybag",
    raison: "indisponible",
  });
  assert.match(indispo.ceQuiVaSePasser, /github\.com\/pinfada\/sharemybag/);
  assert.match(indispo.ceQuiVaSePasser, /n'est pas disponible à cette adresse/);
  assert.match(indispo.ceQuiVaSePasser, /aucune autre application n'est proposée/);
  assert.ok(indispo.proprietaire !== null);
  assert.match(indispo.proprietaire.titre, /propriétaire/);
  assert.match(indispo.proprietaire.diagnostic, /dépôts privés ne peuvent pas encore/i);
  assert.equal(indispo.proprietaire.etapes.length, 3);
  assert.equal(
    indispo.proprietaire.lienWorkflow.href,
    "https://github.com/pinfada/sharemybag/new/main?filename=.github/workflows/ouvrir-dans-un-coffre.yml",
  );
  assert.match(indispo.proprietaire.lienGuide.href, /docs\/publier-son-application\.md$/);

  const nonSignee = textesApplicationIndisponible({
    depot: "acme/appli",
    raison: "bundle-absent",
  });
  assert.ok(nonSignee.proprietaire !== null);
  assert.match(nonSignee.proprietaire.diagnostic, /ouvrir-dans-un-coffre\.yml/);
  assert.equal(nonSignee.proprietaire.lienWorkflow.href, "https://github.com/acme/appli/actions");

  const sansEcho = textesApplicationIndisponible({
    depot: "evil/../../secret123",
    raison: "lien-invalide",
  });
  assert.doesNotMatch(sansEcho.ceQuiVaSePasser, /secret123/);
  assert.doesNotMatch(sansEcho.ceQuiVaSePasser, /evil/);
  assert.equal(sansEcho.proprietaire, null, "aucun bloc ni lien propriétaire sur lien mal formé");

  const textes = textesEditeurVerifie({
    depot: resume.depot,
    idDepot: resume.idDepot,
    tag: resume.tag,
    workflow: resume.workflow,
    origine: "https://coffre.example",
  });
  assert.match(textes.identite, /github\.com\/acme\/appli/);
  assert.match(textes.identite, /dépôt n° 789012/);
  assert.match(textes.publication, /v1\.4\.0/);
  assert.match(textes.publication, /\.github\/workflows\/ouvrir-dans-un-coffre\.yml/);
  assert.match(textes.epinglage, /n'acceptera que les versions publiées par ce dépôt/);
  assert.match(textes.origineCoquille, /https:\/\/coffre\.example/);
});

// --- 5. `&tag=` demandé au démarrage et reprise sans fragment d'un coffre déjà épinglé -----------

test("`appliquerLaDistribution` refuse une version signée différente du `&tag=` demandé par le lien", async () => {
  const { magasin } = magasinVide();
  const epinglage = {
    depot: "acme/appli",
    idDepot: "789012",
    workflow: WORKFLOW_APPLICATION_TIERCE,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  };
  await rangerLEpinglage({ magasin, cleDeVolume, epinglage });
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  const descripteur = descripteurRelais("acme/appli", { version: "1.3.0" });
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const lu = { present: true, descripteur, octets, bundle: BUNDLE };
  const verdict = await appliquerLaDistribution({
    lu,
    etat,
    tagAttendu: "v1.4.0",
    racine: RACINE,
    verifierBundle: async () => ({
      ok: true,
      certificat: certificatPour("acme/appli", "v1.3.0", { idDepot: "789012" }),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
    }),
    magasin,
    cleDeVolume,
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, C.editeurInattendu);
});

test("coffre déjà épinglé sur un dépôt tiers rouvert SANS fragment : lit automatiquement le relais du dépôt épinglé", async () => {
  const { magasin } = magasinVide();
  const epinglage = {
    depot: "acme/appli",
    idDepot: "789012",
    workflow: WORKFLOW_APPLICATION_TIERCE,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  };
  await rangerLEpinglage({ magasin, cleDeVolume, epinglage });
  const descripteur = descripteurRelais("acme/appli", { version: "1.4.0" });
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const demandes = [];
  const recuperer = async (chemin) => {
    demandes.push(chemin);
    if (chemin === "/distributions/github.com/acme/appli/latest.json") {
      return reponseJson({ tag: "v1.4.0" });
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (chemin === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, 404);
  };
  const verifierBundle = async () => ({
    ok: true,
    certificat: certificatPour("acme/appli", "v1.4.0", { idDepot: "789012" }),
    sujets: [{ nom: "application.json", digest: { sha256: sha256(octets) } }],
  });

  const depart = await lireEtPreparer({
    cleDeVolume,
    nom: "application",
    miseAJour: false,
    delaiMs: 1000,
    fragment: "",
    lire: ({ fragment, distribution }) => lireLeDescripteur({ recuperer, fragment, distribution }),
    lireManifeste: async () => ({
      app: { id: "appli-tierce", version: "1.4.0", schema: "20260815120000" },
    }),
    distribution: { magasin, racine: RACINE, verifierBundle },
  });
  assert.equal(depart.rendu, undefined);
  assert.deepEqual(demandes, [
    "/distributions/github.com/acme/appli/latest.json",
    "/distributions/github.com/acme/appli/application.json",
    "/distributions/github.com/acme/appli/application.json.sigstore.json",
  ]);

  // Ouvert avec un lien d'un AUTRE dépôt : jamais ré-épinglé, refusé EDITEUR_INATTENDU.
  const autreDesc = descripteurRelais("autre/appli", { version: "1.0.0" });
  const autreOctets = new TextEncoder().encode(JSON.stringify(autreDesc));
  const constat = await constaterPourLaPage({
    nom: "application",
    cleDeVolume,
    magasin,
    fragment: "#ouvrir=github.com/autre/appli&tag=v1.0.0",
    lire: ({ fragment, distribution }) =>
      lireLeDescripteur({
        recuperer: async (chemin) =>
          chemin.endsWith("application.json") ? reponseJson(autreDesc) : reponseJson(BUNDLE),
        fragment,
        distribution,
      }),
    lireManifeste: async () => ({
      app: { id: "appli-tierce", version: "1.4.0", schema: "20260815120000" },
    }),
    distribution: {
      magasin,
      racine: RACINE,
      verifierBundle: async () => ({
        ok: true,
        certificat: certificatPour("autre/appli", "v1.0.0", { idDepot: "999999" }),
        sujets: [{ nom: "application.json", digest: { sha256: sha256(autreOctets) } }],
      }),
    },
  });
  assert.equal(constat.issue, "refus");
  assert.equal(constat.code, C.editeurInattendu);
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).epinglage.depot, "acme/appli");

  // Fragment de distribution mal formé : refusé avant toute lecture réseau.
  const refusLien = await lireEtPreparer({
    cleDeVolume,
    nom: "application",
    miseAJour: false,
    delaiMs: 1000,
    fragment: "#ouvrir=github.com/acme/appli&inconnu=1",
    lire: () => assert.fail("aucune lecture attendue sur lien mal formé"),
    lireManifeste: () => assert.fail("aucune lecture du volume attendue"),
    distribution: { magasin, racine: RACINE, verifierBundle },
  });
  assert.equal(refusLien.rendu?.demarree, false);
  assert.equal(refusLien.rendu?.code, C.distributionNonSignee);
});

// Régression #347 : vrais octets et bundle de publication v1.1.0, sans verdict injecté au nominal.
async function referenceSignee() {
  const lire = (nom) => readFile(new URL(`../fixtures/sigstore/${nom}`, import.meta.url));
  const corps = await lire("reference-1.1.0.application.json");
  const bundle = JSON.parse(await lire("reference-1.1.0.sigstore.json"));
  const racine = JSON.parse(
    await readFile(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url)),
  );
  return { corps, bundle, racine };
}

test("référence épinglée rouverte SANS fragment : relais signé, identité stricte et substitutions refusées", async (t) => {
  const { corps, bundle, racine } = await referenceSignee();
  const { magasin } = magasinVide();
  const fragmentAttendu = `#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`;
  const prefixe = `/distributions/github.com/${IDENTITE_REFERENCE.depot}/`;
  const demandes = [];
  let bundleServi = bundle;
  const recuperer = async (chemin) => {
    demandes.push(chemin);
    if (chemin === `${prefixe}latest.json`) return reponseJson({ tag: "v1.1.0" });
    if (chemin === `${prefixe}application.json`) return reponseJson(corps.toString());
    if (chemin === `${prefixe}application.json.sigstore.json` && bundleServi !== null) {
      return reponseJson(bundleServi);
    }
    return reponseJson({}, 404);
  };
  const creation = await verifierDistributionPourCreation({
    fragment: fragmentAttendu,
    recuperer,
    racine,
  });
  assert.equal(creation.ok, true);
  await scellerEpinglageDeCreation({ creation, magasin, cleDeVolume });
  const avant = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.deepEqual(avant.epinglage, IDENTITE_REFERENCE);
  const lire = ({ fragment, distribution }) => {
    assert.equal(fragment, fragmentAttendu);
    assert.equal(distribution, true);
    return lireLeDescripteur({ fragment, distribution, recuperer });
  };
  const rouvrir = (verifierBundle) =>
    lireLeDescripteurVerifie({
      cleDeVolume,
      magasin,
      fragment: "",
      lire,
      persister: true,
      distribution: { racine, verifierBundle },
    });

  demandes.length = 0;
  const resultat = await rouvrir();
  assert.equal(resultat.refus, undefined);
  assert.equal(resultat.lu.descripteur.application.version, "1.1.0");
  assert.deepEqual(resultat.lu.distribution.bundle, bundle);
  assert.deepEqual(demandes, [
    `${prefixe}latest.json`,
    `${prefixe}application.json`,
    `${prefixe}application.json.sigstore.json`,
  ]);

  // La crypto réelle est acquise ; on varie seulement l'identité certifiée pour isoler sa garde.
  const verifie = await verifierBundleSigstore({ bundle, racine });
  assert.equal(verifie.ok, true);
  for (const [nom, certificat] of [
    ["dépôt tiers", certificatPour("autre/appli", "v1.1.0")],
    ["idDepot différent", { ...verifie.certificat, idDepot: "1343699084" }],
  ]) {
    await t.test(nom, async () => {
      const refus = await rouvrir(async () => ({ ...verifie, certificat }));
      assert.equal(refus.refus, C.editeurInattendu);
    });
  }
  await t.test("bundle absent", async () => {
    bundleServi = null;
    assert.equal((await rouvrir()).refus, C.distributionNonSignee);
  });
  await t.test("signature du bundle altérée", async () => {
    bundleServi = structuredClone(bundle);
    const signature = bundleServi.dsseEnvelope.signatures[0];
    const octets = Buffer.from(signature.sig, "base64");
    octets[0] ^= 1;
    signature.sig = octets.toString("base64");
    assert.equal((await rouvrir()).refus, C.distributionNonSignee);
  });
  assert.deepEqual(await lireLEtatDEpinglage({ magasin, cleDeVolume }), avant);
});

test("adresse nue sans épinglage : lecture locale inchangée, avec ou sans clé de coffre", async () => {
  const { magasin } = magasinVide();
  for (const cle of [undefined, cleDeVolume]) {
    const lu = { present: false, motif: "coffre local" };
    const resultat = await lireLeDescripteurVerifie({
      cleDeVolume: cle,
      magasin,
      fragment: "",
      lire: (entrees) => {
        assert.deepEqual(entrees, { cleDeVolume: cle });
        return lu;
      },
      distribution: { verifierBundle: () => assert.fail("aucune vérification sans épinglage") },
    });
    assert.deepEqual(resultat, { lu });
  }
});
