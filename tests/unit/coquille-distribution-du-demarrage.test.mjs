/**
 * La DISTRIBUTION SIGNÉE au DÉMARRAGE (#347, tranche 3 ; ADR 0059 §§ 2, 4, 9) : quand le coffre a un
 * éditeur ÉPINGLÉ, `application.json` est vérifié — cryptographie, sujet, identité, plancher —
 * AVANT toute décision de déphasage, donc avant toute admission, installation ou migration. Sans
 * épinglage, rien ne change : les coffres et les parcours d'avant ne voient pas une ligne de ce
 * module.
 *
 * Le vérificateur cryptographique est INJECTÉ ici (il ne rend que ce que la vraie fonction rend, voir
 * `coquille-distribution-signee.test.mjs`) : ces épreuves tiennent l'ORDRE, le PERSISTANT et la
 * COMPATIBILITÉ. La cryptographie réelle est éprouvée sur de vrais bundles, et dans Chromium.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  adresseDuBundle,
  appliquerLaDistribution,
  chargerLaRacine,
  lireLEtatDEpinglage,
  rangerLEpinglage,
} from "../../src/coquille/distribution-du-demarrage.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { optionsDuBoot } from "../../src/coquille/boot-du-paquet.mjs";
import { repliHorsConnexion } from "../../src/coquille/hors-connexion.mjs";
import { descripteurDuPaquet } from "../../src/coquille/mise-a-jour-applicative.mjs";
import {
  constaterPourLaPage,
  lireEtPreparer,
  rangementAvantLIntention,
} from "../../src/coquille/preparation-du-demarrage.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const EPINGLAGE = Object.freeze({
  depot: "owner/appli",
  idDepot: "123456",
  workflow: WORKFLOW_APPLICATION_TIERCE,
  emetteur: EMETTEUR_GITHUB_ACTIONS,
  runner: RUNNER_GITHUB_HEBERGE,
});
const RACINE = Object.freeze({ racine: "factice" });
const BUNDLE = Object.freeze({ bundle: "factice" });
const cleDeVolume = async () => new Uint8Array(32).fill(7);
const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

const certificatDe = (tag) => {
  const url = `https://github.com/${EPINGLAGE.depot}`;
  const uri = `${url}/${EPINGLAGE.workflow}@refs/tags/${tag}`;
  return {
    emetteur: EPINGLAGE.emetteur,
    runner: EPINGLAGE.runner,
    urlDepot: url,
    idDepot: EPINGLAGE.idDepot,
    reference: `refs/tags/${tag}`,
    san: uri,
    buildSignerUri: uri,
  };
};

/** Un descripteur servi : ses OCTETS (ceux que la signature couvre) et l'objet qui en est lu. */
function servi({ version = "1.0.0", plancher } = {}) {
  const descripteur = descripteurDEpreuve();
  descripteur.application.version = version;
  if (plancher !== undefined) descripteur.plancher = plancher;
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  return { present: true, descripteur, octets, bundle: BUNDLE };
}

/** Un vérificateur qui nomme les octets reçus et le certificat de l'étiquette `v<version>`. */
function verificateurValide(lu, appels = []) {
  const { version } = lu.descripteur.application;
  return async ({ bundle, racine }) => {
    appels.push({ bundle, racine });
    return Object.freeze({
      ok: true,
      certificat: certificatDe(`v${version}`),
      sujets: [{ nom: "application.json", digest: { sha256: sha256(lu.octets) } }],
    });
  };
}

function magasinVide() {
  const primitives = primitivesEnMemoire();
  return { primitives, magasin: creerMagasinDArtefacts({ primitives }) };
}

async function magasinEpingle({ plancherSigne = null } = {}) {
  const coffre = magasinVide();
  await rangerLEpinglage({
    magasin: coffre.magasin,
    cleDeVolume,
    epinglage: EPINGLAGE,
    plancherSigne,
  });
  return coffre;
}

const coffreALaVersion = (version) => async () => ({
  app: { id: "railsbox-vault-reference", version, schema: "20260815120000" },
});

/** Joue `lireEtPreparer` en journalisant l'ordre des gestes. */
function demarrer({ lu, magasin, verifierBundle, version = null, racine = RACINE }) {
  const journal = [];
  const resultat = lireEtPreparer({
    cleDeVolume,
    nom: "application",
    miseAJour: false,
    delaiMs: 1000,
    lire: async (entrees) => (journal.push(["lire", entrees]), lu),
    lireManifeste: async () => (
      journal.push(["manifeste"]),
      version === null ? null : coffreALaVersion(version)()
    ),
    distribution: {
      magasin,
      racine,
      verifierBundle: async (entrees) => (journal.push(["verifier"]), verifierBundle(entrees)),
    },
  });
  return { journal, resultat };
}

// --- Sans épinglage : 100 % compatible ---------------------------------------------------------

test("sans épinglage, le démarrage est INCHANGÉ : aucun octet signé demandé, aucun vérificateur", async () => {
  const { magasin } = magasinVide();
  const lu = { present: true, descripteur: descripteurDEpreuve() };
  const { journal, resultat } = demarrer({
    lu,
    magasin,
    version: "1.0.0",
    verifierBundle: () => assert.fail("le vérificateur ne doit pas être appelé"),
  });
  const { rendu, prepare } = await resultat;
  assert.equal(rendu, undefined);
  assert.equal(prepare.descripteur.application.version, "1.0.0");
  assert.deepEqual(
    journal.map(([geste]) => geste),
    ["lire", "manifeste"],
  );
  assert.equal("distribution" in journal[0][1], false, "la lecture ne réclame ni octets ni bundle");
});

test("sans magasin (pas d'OPFS), le démarrage est inchangé", async () => {
  const lu = { present: true, descripteur: descripteurDEpreuve() };
  const { resultat } = demarrer({
    lu,
    magasin: null,
    version: "1.0.0",
    verifierBundle: () => assert.fail("le vérificateur ne doit pas être appelé"),
  });
  assert.equal((await resultat).rendu, undefined);
});

// --- Avec épinglage : la vérification précède le déphasage -------------------------------------

test("épinglé : la lecture RÉCLAME les octets signés et le bundle", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi();
  const { journal, resultat } = demarrer({
    lu,
    magasin,
    verifierBundle: verificateurValide(lu),
  });
  await resultat;
  assert.equal(journal[0][1].distribution, true);
});

test("épinglé et signé : vérifié AVANT que le manifeste du volume ne soit lu", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi();
  const appels = [];
  const { journal, resultat } = demarrer({
    lu,
    magasin,
    version: "1.0.0",
    verifierBundle: verificateurValide(lu, appels),
  });
  const { rendu, lu: rendue, prepare } = await resultat;
  assert.equal(rendu, undefined);
  assert.deepEqual(
    journal.map(([geste]) => geste),
    ["lire", "verifier", "manifeste"],
  );
  assert.equal(appels[0].bundle, BUNDLE);
  assert.equal(appels[0].racine, RACINE);
  assert.equal(prepare.descripteur.application.version, "1.0.0");
  assert.deepEqual(rendue.distribution, { octets: lu.octets, bundle: BUNDLE });
});

test("épinglé et NON signé : refus typé, le manifeste du volume n'est jamais lu", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const avant = [...primitives.fichiers.keys()].sort();
  const { journal, resultat } = demarrer({
    lu: servi(),
    magasin,
    version: "0.9.0",
    verifierBundle: async () => ({ ok: false, code: C.distributionNonSignee, raison: "signature" }),
  });
  const { rendu } = await resultat;
  assert.equal(rendu.demarree, false);
  assert.equal(rendu.code, C.distributionNonSignee);
  assert.deepEqual(
    journal.map(([geste]) => geste),
    ["lire", "verifier"],
    "aucune décision de déphasage n'a eu lieu",
  );
  assert.deepEqual([...primitives.fichiers.keys()].sort(), avant, "rien n'a été écrit");
});

test("épinglé, sans bundle servi : DISTRIBUTION_NON_SIGNEE, le vérificateur n'est même pas appelé", async () => {
  const { magasin } = await magasinEpingle();
  for (const bundle of [null, undefined]) {
    const lu = { ...servi(), bundle };
    const { journal, resultat } = demarrer({
      lu,
      magasin,
      verifierBundle: () => assert.fail("pas de bundle : pas de vérification"),
    });
    const { rendu } = await resultat;
    assert.equal(rendu.code, C.distributionNonSignee);
    assert.equal(
      journal.some(([geste]) => geste === "manifeste"),
      false,
    );
  }
});

test("épinglé, sans octets signés (lecture qui n'en rend pas) : refusé, jamais « au mieux »", async () => {
  const { magasin } = await magasinEpingle();
  const { octets, ...sansOctets } = servi();
  assert.ok(octets);
  const { resultat } = demarrer({
    lu: sansOctets,
    magasin,
    verifierBundle: () => assert.fail("pas d'octets : pas de vérification"),
  });
  assert.equal((await resultat).rendu.code, C.distributionNonSignee);
});

test("épinglé, mauvais éditeur : EDITEUR_INATTENDU", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi();
  const autre = async () => ({
    ok: true,
    certificat: { ...certificatDe("v1.0.0"), idDepot: "999" },
    sujets: [{ nom: "application.json", digest: { sha256: sha256(lu.octets) } }],
  });
  const { resultat } = demarrer({ lu, magasin, verifierBundle: autre });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.editeurInattendu);
});

test("épinglé, étiquette dérivée de la version SIGNÉE : v<version>, jamais un autre paramètre", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi({ version: "2.3.4" });
  const { resultat } = demarrer({
    lu,
    magasin,
    version: "2.3.4",
    verifierBundle: verificateurValide(lu),
  });
  assert.equal((await resultat).rendu, undefined, "le certificat de v2.3.4 convient à la 2.3.4");
  const trompe = async () => ({
    ok: true,
    certificat: certificatDe("v2.3.5"),
    sujets: [{ nom: "application.json", digest: { sha256: sha256(lu.octets) } }],
  });
  const refus = await demarrer({ lu, magasin, verifierBundle: trompe }).resultat;
  assert.equal(refus.rendu.code, C.editeurInattendu);
});

test("épinglé, descripteur dont les octets ne sont pas un JSON de version : refusé", async () => {
  const { magasin } = await magasinEpingle();
  for (const octets of [
    new TextEncoder().encode("pas du json"),
    new TextEncoder().encode(JSON.stringify({ application: {} })),
    new TextEncoder().encode(JSON.stringify({ application: { version: 5 } })),
    new TextEncoder().encode("[]"),
  ]) {
    // L'objet décidé égale les octets signés : c'est la VERSION qui manque, pas une divergence.
    let descripteur;
    try {
      descripteur = JSON.parse(new TextDecoder().decode(octets));
    } catch {
      descripteur = null;
    }
    const { resultat } = demarrer({
      lu: { ...servi(), octets, ...(descripteur === null ? {} : { descripteur }) },
      magasin,
      verifierBundle: () => assert.fail("pas de version : pas de vérification"),
    });
    const { rendu } = await resultat;
    assert.equal(rendu.code, C.distributionNonSignee);
  }
});

test("épinglé, racine de confiance illisible : refusé, le vérificateur n'est pas appelé", async () => {
  const { magasin } = await magasinEpingle();
  const { resultat } = demarrer({
    lu: servi(),
    magasin,
    racine: () => Promise.reject(new Error("réseau")),
    verifierBundle: () => assert.fail("pas de racine : pas de vérification"),
  });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.distributionNonSignee);
});

test("la racine peut être une fonction (chargement à la demande), appelée une fois et seulement épinglé", async () => {
  let charges = 0;
  const racine = async () => ((charges += 1), RACINE);
  const vide = magasinVide();
  const nonEpingle = { present: true, descripteur: descripteurDEpreuve() };
  await demarrer({
    lu: nonEpingle,
    magasin: vide.magasin,
    version: "1.0.0",
    racine,
    verifierBundle: () => assert.fail("non épinglé"),
  }).resultat;
  assert.equal(charges, 0, "un coffre sans épinglage ne charge jamais la racine");
  const { magasin } = await magasinEpingle();
  const lu = servi();
  await demarrer({ lu, magasin, version: "1.0.0", racine, verifierBundle: verificateurValide(lu) })
    .resultat;
  assert.equal(charges, 1);
});

// --- Le plancher signé : persisté, monotone -----------------------------------------------------

test("un plancher signé plus haut est PERSISTÉ avant la décision, et ne recule jamais", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi({ version: "1.4.0", plancher: "1.2.0" });
  await demarrer({ lu, magasin, version: "1.0.0", verifierBundle: verificateurValide(lu) })
    .resultat;
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, "1.2.0");
  // Une version plus récente sans plancher n'efface pas le plancher vu.
  const suivante = servi({ version: "1.5.0" });
  await demarrer({
    lu: suivante,
    magasin,
    version: "1.4.0",
    verifierBundle: verificateurValide(suivante),
  }).resultat;
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, "1.2.0");
  // Un plancher plus haut le relève.
  const relevee = servi({ version: "1.6.0", plancher: "1.5.0" });
  await demarrer({
    lu: relevee,
    magasin,
    version: "1.5.0",
    verifierBundle: verificateurValide(relevee),
  }).resultat;
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, "1.5.0");
});

test("une version sous le plancher vu est REFUSÉE (rejeu), le plancher reste", async () => {
  const { magasin } = await magasinEpingle({ plancherSigne: "1.3.0" });
  const lu = servi({ version: "1.2.0" });
  const { journal, resultat } = demarrer({
    lu,
    magasin,
    version: "1.0.0",
    verifierBundle: verificateurValide(lu),
  });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.applicationAnterieure);
  assert.equal(
    journal.some(([geste]) => geste === "manifeste"),
    false,
  );
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, "1.3.0");
});

test("une ancienne version signée qui porte un plancher plus haut RELÈVE le plancher, même refusée", async () => {
  const { magasin } = await magasinEpingle({ plancherSigne: "1.0.0" });
  const lu = servi({ version: "1.1.0", plancher: "1.2.0" });
  const { resultat } = demarrer({ lu, magasin, verifierBundle: verificateurValide(lu) });
  assert.equal((await resultat).rendu.code, C.applicationAnterieure);
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, "1.2.0");
});

test("un refus d'identité ou de signature n'écrit JAMAIS de plancher", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const avant = primitives.ecritures.length;
  const lu = servi({ version: "1.4.0", plancher: "1.3.0" });
  const mauvais = async () => ({
    ok: true,
    certificat: { ...certificatDe("v1.4.0"), idDepot: "999" },
    sujets: [{ nom: "application.json", digest: { sha256: sha256(lu.octets) } }],
  });
  await demarrer({ lu, magasin, verifierBundle: mauvais }).resultat;
  assert.equal(primitives.ecritures.length, avant);
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne, null);
});

// --- L'état d'épinglage : scellé, refusé s'il est abîmé ----------------------------------------

test("lireLEtatDEpinglage : null sans fichier, l'état après un rangement", async () => {
  const { magasin } = magasinVide();
  assert.equal(await lireLEtatDEpinglage({ magasin, cleDeVolume }), null);
  assert.equal(await lireLEtatDEpinglage({ magasin: null, cleDeVolume }), null);
  await rangerLEpinglage({ magasin, cleDeVolume, epinglage: EPINGLAGE, plancherSigne: "1.1.0" });
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.deepEqual(etat.epinglage, EPINGLAGE);
  assert.equal(etat.plancherSigne, "1.1.0");
});

test("un fichier d'épinglage ABÎMÉ ou scellé par un autre coffre : refus, jamais « non épinglé »", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const nom = [...primitives.fichiers.keys()].find((n) => n.startsWith("epinglage"));
  assert.ok(nom, "le fichier d'épinglage existe");
  const octets = primitives.fichiers.get(nom);
  const altere = Uint8Array.from(octets);
  altere[30] ^= 1;
  primitives.fichiers.set(nom, altere);
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.equal(etat.refus, C.distributionNonSignee);
  const lu = servi();
  const { resultat } = demarrer({
    lu,
    magasin,
    verifierBundle: () => assert.fail("épinglage abîmé : rien n'est vérifié"),
  });
  assert.equal((await resultat).rendu.code, C.distributionNonSignee);
  // Un coffre voisin (autre clé) ne lit pas cet épinglage.
  primitives.fichiers.set(nom, octets);
  const autreCle = async () => new Uint8Array(32).fill(9);
  assert.equal(
    (await lireLEtatDEpinglage({ magasin, cleDeVolume: autreCle })).refus,
    C.distributionNonSignee,
  );
});

test("rangerLEpinglage : un autre éditeur ne REMPLACE pas l'éditeur épinglé", async () => {
  const { magasin } = await magasinEpingle({ plancherSigne: "1.2.0" });
  const resultat = await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: { ...EPINGLAGE, idDepot: "999" },
    plancherSigne: "9.0.0",
  });
  assert.equal(resultat, "refuse");
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  assert.equal(etat.epinglage.idDepot, "123456");
  assert.equal(etat.plancherSigne, "1.2.0");
});

test("rangerLEpinglage : le plancher ne recule pas, et sans magasin rien n'est rangé", async () => {
  const { magasin } = await magasinEpingle({ plancherSigne: "1.2.0" });
  assert.equal(
    await rangerLEpinglage({ magasin, cleDeVolume, epinglage: EPINGLAGE, plancherSigne: "1.1.0" }),
    "refuse",
  );
  assert.equal(
    await rangerLEpinglage({ magasin, cleDeVolume, epinglage: EPINGLAGE, plancherSigne: null }),
    "refuse",
  );
  assert.equal(
    await rangerLEpinglage({
      magasin: null,
      cleDeVolume,
      epinglage: EPINGLAGE,
      plancherSigne: null,
    }),
    "absent",
  );
});

// --- Hors connexion : le rangé repasse par la même vérification --------------------------------

test("hors connexion, épinglé : le descripteur rangé est VÉRIFIÉ de nouveau, avec le bundle rangé", async () => {
  const { magasin } = await magasinEpingle();
  const signe = servi();
  const lu = {
    present: true,
    descripteur: signe.descripteur,
    horsConnexion: { rangeLe: 42, manifesteV86: { artifacts: [] } },
    distribution: { octets: signe.octets, bundle: BUNDLE },
  };
  const appels = [];
  const { journal, resultat } = demarrer({
    lu,
    magasin,
    version: "1.0.0",
    verifierBundle: verificateurValide(signe, appels),
  });
  const { rendu } = await resultat;
  assert.equal(rendu, undefined);
  assert.equal(appels.length, 1);
  assert.deepEqual(
    journal.map(([geste]) => geste),
    ["lire", "verifier", "manifeste"],
  );
});

test("hors connexion, épinglé, rangé SANS bundle (rangé avant l'épinglage) : refusé", async () => {
  const { magasin } = await magasinEpingle();
  const lu = {
    present: true,
    descripteur: descripteurDEpreuve(),
    horsConnexion: { rangeLe: 42, manifesteV86: { artifacts: [] } },
  };
  const { resultat } = demarrer({
    lu,
    magasin,
    version: "1.0.0",
    verifierBundle: () => assert.fail("pas de bundle rangé : pas de vérification"),
  });
  assert.equal((await resultat).rendu.code, C.distributionNonSignee);
});

test("hors connexion, un rangé sans descripteur n'est pas jugé : le refus du repli passe d'abord", async () => {
  const { magasin } = await magasinEpingle();
  const lu = { present: false, horsConnexion: true, code: C.horsLigneSansCopie, motif: "x" };
  const { resultat } = demarrer({
    lu,
    magasin,
    verifierBundle: () => assert.fail("rien à vérifier"),
  });
  assert.equal((await resultat).rendu.code, C.horsLigneSansCopie);
});

test("épinglé, origine sans application : « sans application », rien n'est vérifié", async () => {
  const { magasin } = await magasinEpingle();
  const { resultat } = demarrer({
    lu: { present: false, motif: "aucun descripteur servi (404)" },
    magasin,
    verifierBundle: () => assert.fail("rien à vérifier"),
  });
  assert.deepEqual((await resultat).rendu, {
    demarree: false,
    motif: "aucun descripteur servi (404)",
  });
});

// --- Le constat de la page : même vérification, sans rien écrire -------------------------------

function constater({ lu, magasin, verifierBundle }) {
  const appels = [];
  const demandes = [];
  return {
    appels,
    demandes,
    resultat: constaterPourLaPage({
      nom: "application",
      cleDeVolume,
      magasin,
      lireManifeste: async () => {
        appels.push("manifeste");
        return coffreALaVersion("1.0.0")();
      },
      lire: async (entrees) => (demandes.push(entrees), lu),
      distribution: { magasin, racine: RACINE, verifierBundle },
    }),
  };
}

test("le constat de la page : non signé → refus publié, le manifeste n'est pas lu", async () => {
  const { magasin } = await magasinEpingle();
  const { appels, resultat } = constater({
    lu: servi(),
    magasin,
    verifierBundle: async () => ({ ok: false, code: C.distributionNonSignee, raison: "signature" }),
  });
  const publie = await resultat;
  assert.equal(publie.issue, "refus");
  assert.equal(publie.code, C.distributionNonSignee);
  assert.deepEqual(appels, []);
});

test("le constat de la page : signé → décision publiée ; le plancher n'est PAS écrit par la page", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const avant = primitives.ecritures.length;
  const lu = servi({ version: "1.0.0", plancher: "1.0.0" });
  const { resultat } = constater({ lu, magasin, verifierBundle: verificateurValide(lu) });
  const publie = await resultat;
  assert.notEqual(publie.issue, "refus");
  assert.equal(primitives.ecritures.length, avant, "la page ne persiste rien");
});

test("le constat de la page, sans épinglage : inchangé", async () => {
  const { magasin } = magasinVide();
  const { resultat } = constater({
    lu: { present: true, descripteur: descripteurDEpreuve() },
    magasin,
    verifierBundle: () => assert.fail("non épinglé"),
  });
  const publie = await resultat;
  assert.notEqual(publie.issue, "refus");
});

// --- appliquerLaDistribution, directement -----------------------------------------------------

test("appliquerLaDistribution : l'état est rendu avec le verdict, et le plancher persisté une fois", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const lu = servi({ version: "1.4.0", plancher: "1.4.0" });
  const etat = await lireLEtatDEpinglage({ magasin, cleDeVolume });
  const avant = primitives.ecritures.length;
  const verdict = await appliquerLaDistribution({
    lu,
    etat,
    racine: RACINE,
    verifierBundle: verificateurValide(lu),
    magasin,
    cleDeVolume,
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.version, "1.4.0");
  assert.equal(primitives.ecritures.length > avant, true);
  const sansEcriture = await appliquerLaDistribution({
    lu,
    etat: await lireLEtatDEpinglage({ magasin, cleDeVolume }),
    racine: RACINE,
    verifierBundle: verificateurValide(lu),
    magasin,
    cleDeVolume,
  });
  assert.equal(sansEcriture.ok, true);
  const apres = primitives.ecritures.length;
  await appliquerLaDistribution({
    lu,
    etat: await lireLEtatDEpinglage({ magasin, cleDeVolume }),
    racine: RACINE,
    verifierBundle: verificateurValide(lu),
    magasin,
    cleDeVolume,
  });
  assert.equal(primitives.ecritures.length, apres, "un plancher inchangé n'est pas réécrit");
});

test("appliquerLaDistribution sans persister : le plancher n'est pas écrit (constat de la page)", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const lu = servi({ version: "1.4.0", plancher: "1.4.0" });
  const avant = primitives.ecritures.length;
  const verdict = await appliquerLaDistribution({
    lu,
    etat: await lireLEtatDEpinglage({ magasin, cleDeVolume }),
    racine: RACINE,
    verifierBundle: verificateurValide(lu),
    magasin,
    cleDeVolume,
    persister: false,
  });
  assert.equal(verdict.ok, true);
  assert.equal(primitives.ecritures.length, avant);
});

// --- Gardes complémentaires ----------------------------------------------------------------------

test("épinglé, l'objet à décider n'est pas celui que les octets signés portent : refusé, rien n'est vérifié", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi({ version: "1.0.0" });
  const autre = {
    ...lu,
    descripteur: {
      ...lu.descripteur,
      application: { ...lu.descripteur.application, version: "9.9.9" },
    },
  };
  const { journal, resultat } = demarrer({
    lu: autre,
    magasin,
    version: "1.0.0",
    verifierBundle: () => assert.fail("l'objet diffère des octets : pas de vérification"),
  });
  const { rendu } = await resultat;
  assert.equal(rendu.code, C.distributionNonSignee);
  assert.equal(
    journal.some(([geste]) => geste === "manifeste"),
    false,
  );
  const verdict = await appliquerLaDistribution({
    lu: autre,
    etat: { epinglage: EPINGLAGE, plancherSigne: null },
    racine: RACINE,
    verifierBundle: () => assert.fail("pas de vérification"),
    magasin,
    cleDeVolume,
  });
  assert.equal(verdict.raison, "descripteur-different");
});

function distributionAvecPrecedent({ plancher, modifier = () => {} } = {}) {
  const signe = servi({ version: "2.0.0", plancher });
  const { application, paquet } = signe.descripteur;
  signe.descripteur.precedent = {
    application: { ...application, version: "1.0.0" },
    paquet: { ...paquet, sha256: "f".repeat(64) },
  };
  const descripteur = descripteurDuPaquet(signe.descripteur, "precedent");
  modifier(signe.descripteur);
  signe.octets = new TextEncoder().encode(JSON.stringify(signe.descripteur));
  const distribution = { octets: signe.octets, bundle: signe.bundle };
  return {
    lu: { present: true, descripteur, distribution, horsConnexion: {} },
    signe,
    etat: { epinglage: EPINGLAGE, plancherSigne: null },
    racine: RACINE,
    verifierBundle: verificateurValide(signe),
    cleDeVolume,
    persister: false,
  };
}

test("« Plus tard » : le précédent rangé dépend toujours du sujet signé et de l'éditeur épinglé", async () => {
  const { signe, ...entrees } = distributionAvecPrecedent();
  assert.equal((await appliquerLaDistribution(entrees)).ok, true);
  const autreEditeur = { ...entrees.etat, epinglage: { ...EPINGLAGE, idDepot: "999" } };
  assert.equal(
    (await appliquerLaDistribution({ ...entrees, etat: autreEditeur })).code,
    C.editeurInattendu,
  );
  const autresOctets = new TextEncoder().encode(` ${new TextDecoder().decode(signe.octets)}`);
  const lu = { ...entrees.lu, distribution: { ...entrees.lu.distribution, octets: autresOctets } };
  assert.equal((await appliquerLaDistribution({ ...entrees, lu })).raison, "sujet-absent");
});

test("« Plus tard » : en ligne et sous une étiquette explicite, seule la distribution complète convient", async () => {
  const { signe, ...entrees } = distributionAvecPrecedent();
  const lu = { ...signe, descripteur: entrees.lu.descripteur };
  assert.equal((await appliquerLaDistribution({ ...entrees, lu })).raison, "descripteur-different");
  for (const tagAttendu of ["v2.0.0", "v1.0.0"]) {
    assert.equal(
      (await appliquerLaDistribution({ ...entrees, tagAttendu })).raison,
      "descripteur-different",
    );
  }
});

test("« Plus tard » : le paquet doit être le précédent exact d'un descripteur signé valide", async () => {
  const { lu, ...entrees } = distributionAvecPrecedent();
  const descripteur = {
    ...lu.descripteur,
    paquet: { ...lu.descripteur.paquet, sha256: "e".repeat(64) },
  };
  assert.equal(
    (await appliquerLaDistribution({ ...entrees, lu: { ...lu, descripteur } })).raison,
    "descripteur-different",
  );
  for (const modifier of [
    (signe) => delete signe.precedent,
    (signe) => {
      signe.paquet = { ...signe.paquet, sha256: "invalide" };
    },
  ]) {
    const entrees = distributionAvecPrecedent({ modifier });
    assert.equal((await appliquerLaDistribution(entrees)).raison, "descripteur-different");
  }
});

test("« Plus tard » : le plancher signé ou déjà vu refuse le paquet précédent", async () => {
  const signe = distributionAvecPrecedent({ plancher: "2.0.0" });
  const vu = distributionAvecPrecedent({ plancher: "1.0.0" });
  const etat = { ...vu.etat, plancherSigne: "2.0.0" };
  for (const [entrees, releve] of [
    [signe, "2.0.0"],
    [{ ...vu, etat }, undefined],
  ]) {
    const verdict = await appliquerLaDistribution(entrees);
    assert.equal(verdict.raison, "version-sous-plancher");
    assert.equal(verdict.code, C.applicationAnterieure);
    assert.equal(verdict.plancherSigne, releve);
  }
  assert.equal((await appliquerLaDistribution(vu)).ok, true, "le plancher admet sa propre version");
});

test("les raisons de refus sont NOMMÉES : bundle, descripteur, racine, épinglage", async () => {
  const { magasin } = await magasinEpingle();
  const etat = { epinglage: EPINGLAGE, plancherSigne: null };
  const base = {
    etat,
    racine: RACINE,
    magasin,
    cleDeVolume,
    verifierBundle: () => assert.fail("non"),
  };
  assert.equal(
    (await appliquerLaDistribution({ ...base, lu: { ...servi(), bundle: null } })).raison,
    "bundle-absent",
  );
  assert.equal(
    (
      await appliquerLaDistribution({
        ...base,
        lu: { ...servi(), octets: new TextEncoder().encode("x") },
      })
    ).raison,
    "descripteur-illisible",
  );
  assert.equal(
    (
      await appliquerLaDistribution({
        ...base,
        lu: servi(),
        racine: async () => {
          throw new Error("x");
        },
      })
    ).raison,
    "racine-illisible",
  );
});

test("un fichier d'épinglage qui échoue à la LECTURE refuse : « epinglage-illisible », jamais « non épinglé »", async () => {
  const { magasin } = await magasinEpingle();
  const casse = {
    ...magasin,
    lireLEpinglageScelle: async () => {
      throw new Error("verrou");
    },
  };
  const etat = await lireLEtatDEpinglage({ magasin: casse, cleDeVolume });
  assert.deepEqual(etat, { refus: C.distributionNonSignee, raison: "epinglage-illisible" });
  const { resultat } = demarrer({
    lu: servi(),
    magasin: casse,
    verifierBundle: () => assert.fail("épinglage illisible : rien n'est vérifié"),
  });
  assert.equal((await resultat).rendu.code, C.distributionNonSignee);
});

test("un fichier d'épinglage refusé dit POURQUOI : format, sceau, contenu", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const nom = [...primitives.fichiers.keys()].find((n) => n.startsWith("epinglage"));
  const octets = primitives.fichiers.get(nom);
  primitives.fichiers.set(nom, Uint8Array.of(1, 2, 3));
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).raison, "epinglage-format");
  const altere = Uint8Array.from(octets);
  altere[altere.length - 1] ^= 1;
  primitives.fichiers.set(nom, altere);
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).raison, "epinglage-sceau");
});

test("rangerLEpinglage ne remplace pas un épinglage ABÎMÉ : « refuse »", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const nom = [...primitives.fichiers.keys()].find((n) => n.startsWith("epinglage"));
  primitives.fichiers.set(nom, Uint8Array.of(1, 2, 3));
  assert.equal(await rangerLEpinglage({ magasin, cleDeVolume, epinglage: EPINGLAGE }), "refuse");
  assert.deepEqual([...primitives.fichiers.get(nom)], [1, 2, 3]);
});

test("rangerLEpinglage : la date d'épinglage est celle du PREMIER rangement ; une écriture manquée vaut « echec »", async () => {
  const { magasin } = magasinVide();
  assert.equal(
    await rangerLEpinglage({ magasin, cleDeVolume, epinglage: EPINGLAGE, maintenant: () => 1234 }),
    "range",
  );
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).epingleLe, 1234);
  await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: EPINGLAGE,
    plancherSigne: "1.1.0",
    maintenant: () => 99999,
  });
  assert.equal((await lireLEtatDEpinglage({ magasin, cleDeVolume })).epingleLe, 1234);
  const sansEcriture = { ...magasin, ecrireLEpinglageScelle: async () => false };
  assert.equal(
    await rangerLEpinglage({
      magasin: sansEcriture,
      cleDeVolume,
      epinglage: EPINGLAGE,
      plancherSigne: "1.1.0",
    }),
    "echec",
  );
  const quiLeve = {
    ...magasin,
    ecrireLEpinglageScelle: async () => {
      throw new Error("quota");
    },
  };
  assert.equal(
    await rangerLEpinglage({
      magasin: quiLeve,
      cleDeVolume,
      epinglage: EPINGLAGE,
      plancherSigne: "1.1.0",
    }),
    "echec",
  );
});

test("la clé du coffre est EFFACÉE dès que la clé d'épinglage est dérivée", async () => {
  const { magasin } = await magasinEpingle();
  const dek = new Uint8Array(32).fill(7);
  await lireLEtatDEpinglage({ magasin, cleDeVolume: async () => dek });
  assert.deepEqual([...dek], new Array(32).fill(0), "à la lecture");
  const autre = new Uint8Array(32).fill(7);
  await rangerLEpinglage({
    magasin,
    cleDeVolume: async () => autre,
    epinglage: EPINGLAGE,
    plancherSigne: "1.0.0",
  });
  assert.deepEqual([...autre], new Array(32).fill(0), "au rangement");
});

test("chargerLaRacine lit /vendor/sigstore/trusted_root.json de l'origine, sans suivre de redirection", async () => {
  const appels = [];
  const racine = await chargerLaRacine({
    recuperer: async (adresse, options) => {
      appels.push({ adresse, options });
      return { ok: true, status: 200, json: async () => RACINE };
    },
  });
  assert.equal(racine, RACINE);
  assert.match(appels[0].adresse, /\/vendor\/sigstore\/trusted_root\.json$/);
  assert.deepEqual(appels[0].options, { redirect: "error" });
  await assert.rejects(
    chargerLaRacine({ recuperer: async () => ({ ok: false, status: 404 }) }),
    /racine de confiance indisponible \(404\)/,
  );
});

test("adresseDuBundle suit le catalogue", () => {
  assert.equal(adresseDuBundle("#ouvrir=demo"), "/artifacts/demo/application.json.sigstore.json");
});

test("sans octets signés la raison est « bundle-absent » ; des octets non UTF-8 valide ne sont jamais décodés « au mieux »", async () => {
  const { magasin } = await magasinEpingle();
  const base = {
    etat: { epinglage: EPINGLAGE, plancherSigne: null },
    racine: RACINE,
    magasin,
    cleDeVolume,
    verifierBundle: () => assert.fail("non"),
  };
  const { octets, ...sansOctets } = servi();
  assert.ok(octets);
  assert.equal(
    (await appliquerLaDistribution({ ...base, lu: sansOctets })).raison,
    "bundle-absent",
  );
  // Un octet 0xFF dans une chaîne : un décodage tolérant le lirait comme U+FFFD, et l'objet décidé
  // (qui porte U+FFFD) égalerait les octets signés. Le décodage est FATAL.
  const descripteur = descripteurDEpreuve();
  descripteur.note = "\ufffd";
  const brut = new TextEncoder().encode(JSON.stringify(descripteur));
  const place = Buffer.from(brut).indexOf(Buffer.from("\ufffd"));
  const invalide = Uint8Array.from([...brut.slice(0, place), 0xff, ...brut.slice(place + 3)]);
  const verdict = await appliquerLaDistribution({
    ...base,
    lu: { present: true, descripteur, octets: invalide, bundle: BUNDLE },
  });
  assert.equal(verdict.raison, "descripteur-illisible");
});

test("le constat de la page, épinglage abîmé : refus publié, rien n'est lu ni vérifié", async () => {
  const { magasin, primitives } = await magasinEpingle();
  const nom = [...primitives.fichiers.keys()].find((n) => n.startsWith("epinglage"));
  primitives.fichiers.set(nom, Uint8Array.of(1, 2, 3));
  const { appels, resultat } = constater({
    lu: servi(),
    magasin,
    verifierBundle: () => assert.fail("épinglage abîmé : rien n'est vérifié"),
  });
  const publie = await resultat;
  assert.equal(publie.issue, "refus");
  assert.equal(publie.code, C.distributionNonSignee);
  assert.deepEqual(appels, []);
});

test("le constat de la page, sans clé du coffre : aucun épinglage lu, la page ne vérifie rien", async () => {
  const { magasin } = await magasinEpingle();
  const publie = await constaterPourLaPage({
    nom: "application",
    magasin,
    lireManifeste: coffreALaVersion("1.0.0"),
    lire: async () => ({ present: true, descripteur: descripteurDEpreuve() }),
    distribution: { verifierBundle: () => assert.fail("pas de clé : pas de vérification") },
  });
  assert.notEqual(publie.issue, "refus");
});

test("rangementAvantLIntention range la distribution signée avec le descripteur, et la lit au repli", async () => {
  const { magasin } = magasinVide();
  const signee = servi();
  await rangementAvantLIntention({
    horsConnexion: null,
    cleDeVolume,
    descripteur: signee.descripteur,
    runtime: {
      manifesteV86: { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] },
    },
    distributionSignee: { octets: signee.octets, bundle: BUNDLE },
    magasin,
  })({ reserveComplete: true });
  const repli = await repliHorsConnexion({ magasin, cleDeVolume, signaler: () => {} })();
  assert.equal(repli.present, true);
  assert.deepEqual(repli.distribution.bundle, BUNDLE);
  assert.deepEqual([...repli.distribution.octets], [...signee.octets]);
});

test("sans distribution signée, le rangé n'en porte pas : le repli ne rend aucun champ `distribution`", async () => {
  const { magasin } = magasinVide();
  await rangementAvantLIntention({
    horsConnexion: null,
    cleDeVolume,
    descripteur: descripteurDEpreuve(),
    runtime: {
      manifesteV86: { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] },
    },
    magasin,
  })({ reserveComplete: true });
  const repli = await repliHorsConnexion({ magasin, cleDeVolume, signaler: () => {} })();
  assert.equal(repli.present, true);
  assert.equal("distribution" in repli, false);
});

test("les options du boot portent la distribution signée jusqu'au rangement avant l'intention", async () => {
  const { magasin } = magasinVide();
  const signee = servi();
  const options = optionsDuBoot({
    nom: "application",
    manifeste: {},
    ouvrirLeVolumeDuGuest: () => {},
    descripteur: signee.descripteur,
    prepare: { cmdline: "x", delaiMs: 1, migration: false, manifeste: null },
    cleDeVolume,
    reprendreParInstantane: false,
    horsConnexion: null,
    distributionSignee: { octets: signee.octets, bundle: BUNDLE },
    runtime: {
      manifesteV86: { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] },
    },
    magasin,
  });
  await options.avantLeBoot({ reserveComplete: true });
  const repli = await repliHorsConnexion({ magasin, cleDeVolume, signaler: () => {} })();
  assert.deepEqual(repli.distribution.bundle, BUNDLE);
});

test("le constat de la page réclame les octets signés si le coffre est épinglé, et seulement alors", async () => {
  const { magasin } = await magasinEpingle();
  const lu = servi();
  const epingle = constater({ lu, magasin, verifierBundle: verificateurValide(lu) });
  await epingle.resultat;
  assert.equal(epingle.demandes[0].distribution, true);
  const vide = magasinVide();
  const libre = constater({
    lu: { present: true, descripteur: descripteurDEpreuve() },
    magasin: vide.magasin,
    verifierBundle: () => assert.fail("non épinglé"),
  });
  await libre.resultat;
  assert.equal("distribution" in libre.demandes[0], false);
});
