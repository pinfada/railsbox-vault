/**
 * Les PROJETS PROPOSÉS par le coffre (#621 ; ADR 0067, décisions 1 et 4).
 *
 * Les listes sont injectées : celle que la coquille publie est vide. La distribution lue est réellement
 * signée, et sa vérification n'est pas simulée. L'emploi de la liste PUBLIÉE et les coffres déjà créés sont
 * éprouvés dans `coquille-projets-proposes-publies.test.mjs`.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CHAMP_DISTRIBUTION_CREATION,
  distributionCreationDuMessage,
  resumeDeCreationPublie,
  scellerEpinglageDeCreation,
  textesApplicationIndisponible,
  verifierDistributionPourCreation,
} from "../../src/coquille/creation-epinglage.mjs";
import { IDENTITE_REFERENCE } from "../../src/coquille/identite-editeur.mjs";
import {
  PROJETS_PROPOSES,
  REFUS_DE_PROJET,
  declarerLesProjets,
  lireLAdresseDuProjet,
} from "../../src/coquille/projets-proposes.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import {
  ADRESSES,
  DEPOT,
  ID_DEPOT,
  RACINE,
  TAG,
  relaisDEssai,
} from "./support-distribution-essai.mjs";

const LIEN = `#ouvrir=github.com/${DEPOT}`;
const DEPOT_EN_VARIANTE = "Pinfada/RailsBox-Vault-Essai-Distribution";
const AUTRE_PROJET = { depot: "acme/appli", idDepot: "424242" };
const liste = (idDepot = ID_DEPOT) => declarerLesProjets([AUTRE_PROJET, { depot: DEPOT, idDepot }]);

const creer = (projets, { fragment = LIEN, relais = relaisDEssai(), racine = RACINE } = {}) =>
  verifierDistributionPourCreation({
    fragment,
    recuperer: relais.recuperer,
    racine,
    origine: null,
    projets,
  });

// --- Le numéro attendu vient de la liste --------------------------------------------------------------

test("un bon nom avec un mauvais numéro de dépôt est refusé avant toute création", async () => {
  const creation = await creer(liste("1"));
  assert.equal(creation.ok, false);
  assert.equal(creation.code, C.editeurInattendu);
  assert.equal(creation.raison, "idDepot");

  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  const cleDeVolume = () => assert.fail("la clé du coffre n'est pas demandée");
  await assert.rejects(scellerEpinglageDeCreation({ creation, magasin, cleDeVolume }), {
    code: C.editeurInattendu,
  });
  assert.equal(primitives.ecritures.length, 0);
});

test("le même projet, sous son vrai numéro, est accepté", async () => {
  const creation = await creer(liste());
  assert.equal(creation.ok, true);
  assert.equal(creation.epinglage.depot, DEPOT);
  assert.equal(creation.epinglage.idDepot, ID_DEPOT);
});

test("un lien direct aux majuscules différentes désigne le même projet, sous le nom et le numéro de la liste", async () => {
  const fragment = `#ouvrir=github.com/${DEPOT_EN_VARIANTE}`;
  const refuse = await creer(liste("1"), { fragment });
  assert.equal(refuse.code, C.editeurInattendu);
  assert.equal(refuse.raison, "idDepot");

  const relais = relaisDEssai();
  const accepte = await creer(liste(), { fragment, relais });
  assert.equal(accepte.ok, true);
  assert.equal(accepte.epinglage.depot, DEPOT);
  assert.deepEqual(relais.demandees, ADRESSES);
});

test("l'étiquette du lien reste exigée pour un projet de la liste", async () => {
  const relais = relaisDEssai();
  const fragment = `#ouvrir=github.com/${DEPOT_EN_VARIANTE}&tag=`;
  const exacte = await creer(liste(), { fragment: fragment + TAG, relais });
  assert.equal(exacte.ok, true);
  assert.equal(exacte.viaLatest, false);
  assert.deepEqual(relais.demandees, ADRESSES.slice(1));
  assert.equal((await creer(liste(), { fragment: `${fragment}v9.9.9` })).code, C.editeurInattendu);
});

// --- Hors liste, rien ne change ------------------------------------------------------------------------

test("un dépôt hors liste garde le numéro lu dans la signature, liste vide ou non", async () => {
  for (const projets of [[], declarerLesProjets([AUTRE_PROJET])]) {
    const relais = relaisDEssai();
    const creation = await creer(projets, { relais });
    assert.equal(creation.ok, true);
    assert.equal(creation.epinglage.idDepot, ID_DEPOT);
    assert.deepEqual(relais.demandees, ADRESSES);
  }
});

test("un dépôt hors liste est lu avec les majuscules du lien, et garde ses refus", async () => {
  const relais = relaisDEssai();
  const creation = await creer([], { fragment: `#ouvrir=github.com/${DEPOT_EN_VARIANTE}`, relais });
  assert.equal(creation.raison, "descripteur-indisponible");
  assert.deepEqual(relais.demandees, [
    `/distributions/github.com/${DEPOT_EN_VARIANTE}/latest.json`,
  ]);

  const sansBundle = relaisDEssai({ [ADRESSES[2]]: () => new Response("", { status: 404 }) });
  assert.equal((await creer([], { relais: sansBundle })).raison, "bundle-absent");
  assert.equal((await creer([], { racine: null })).raison, "racine-illisible");
});

test("la distribution de référence se crée à l'identique avec une liste non vide", async () => {
  const lire = (nom) =>
    readFile(new URL(`../fixtures/sigstore/reference-1.1.0.${nom}.json`, import.meta.url));
  const servis = {
    "latest.json": '{"tag":"v1.1.0"}',
    "application.json": await lire("application"),
    "application.json.sigstore.json": await lire("sigstore"),
  };
  const creation = await creer(liste(), {
    fragment: `#ouvrir=github.com/${IDENTITE_REFERENCE.depot}`,
    relais: { recuperer: async (adresse) => new Response(servis[adresse.split("/").at(-1)]) },
  });
  assert.equal(creation.ok, true);
  assert.deepEqual(creation.epinglage, IDENTITE_REFERENCE);
});

test("la distribution de référence est interdite dans la liste, quelles que soient ses majuscules", () => {
  const { depot, idDepot } = IDENTITE_REFERENCE;
  for (const nom of [depot, "Pinfada/RailsBox-Vault", depot.toUpperCase()]) {
    for (const numero of [idDepot, "1"]) {
      assert.throws(
        () => declarerLesProjets([AUTRE_PROJET, { depot: nom, idDepot: numero }]),
        /distribution de référence/,
        nom,
      );
    }
  }
});

// --- Une panne n'est pas une absence -------------------------------------------------------------------

const PANNES = {
  "réseau coupé": () => {
    throw new TypeError("réseau indisponible");
  },
  "relais en panne": () => new Response("", { status: 502 }),
  "fichier introuvable": () => new Response("", { status: 404 }),
  redirection: () =>
    new Response("", { status: 302, headers: { Location: "https://ailleurs.test/" } }),
};

test("un projet de la liste en panne est « momentanément injoignable », et aucune autre adresse n'est lue", async (t) => {
  for (const [rang, adresse] of ADRESSES.entries()) {
    for (const [nom, panne] of Object.entries(PANNES)) {
      await t.test(`${adresse.split("/").at(-1)} : ${nom}`, async () => {
        const relais = relaisDEssai({ [adresse]: panne });
        const creation = await creer(liste(), { relais });
        assert.equal(creation.ok, false);
        assert.equal(creation.raison, REFUS_DE_PROJET.momentanementInjoignable);
        assert.equal(creation.depot, DEPOT);
        assert.deepEqual(relais.demandees, ADRESSES.slice(0, rang + 1));
      });
    }
  }
  await t.test("racine de confiance illisible", async () => {
    const creation = await creer(liste(), { racine: null });
    assert.equal(creation.raison, REFUS_DE_PROJET.momentanementInjoignable);
  });
});

test("le refus « momentanément injoignable » atteint la page et ne dit ni absence ni défaut de signature", async () => {
  const relais = relaisDEssai({ [ADRESSES[0]]: PANNES["relais en panne"] });
  const resume = resumeDeCreationPublie(await creer(liste(), { relais }));
  const recu = distributionCreationDuMessage({ [CHAMP_DISTRIBUTION_CREATION]: resume });
  assert.deepEqual(recu, {
    ok: false,
    code: C.distributionNonSignee,
    raison: REFUS_DE_PROJET.momentanementInjoignable,
    depot: DEPOT,
  });
  const textes = textesApplicationIndisponible(recu);
  assert.match(textes.titre, /momentanément injoignable/);
  assert.match(textes.ceQuiVaSePasser, new RegExp(`github\\.com/${DEPOT}`));
  assert.doesNotMatch(textes.ceQuiVaSePasser, /signée|n'a été trouvée/);
  assert.equal(textes.proprietaire, null);
  // Sans dépôt valide, aucun nom n'est recopié et le texte d'avant s'applique.
  const sansDepot = textesApplicationIndisponible({ raison: recu.raison });
  assert.equal(sansDepot.titre, "Cette application n'est pas disponible");
});

// --- L'adresse collée ----------------------------------------------------------------------------------

test("l'adresse collée désigne le projet de la liste, quelles que soient ses majuscules", () => {
  for (const adresse of [
    `https://github.com/${DEPOT}`,
    `  https://github.com/${DEPOT}/\n`,
    `HTTPS://GitHub.com/${DEPOT_EN_VARIANTE}`,
    `http://www.github.com/${DEPOT}.git`,
    `https://github.com/${DEPOT}/tree/main/app`,
    `https://github.com/${DEPOT}?tab=readme-ov-file#readme`,
    `github.com/${DEPOT}`,
    DEPOT,
  ]) {
    assert.deepEqual(
      lireLAdresseDuProjet(adresse, liste()),
      { ok: true, projet: { depot: DEPOT, idDepot: ID_DEPOT }, fragment: LIEN },
      adresse,
    );
  }
});

test("le lien rendu par l'adresse collée ouvre le projet sous le numéro de la liste", async () => {
  const { fragment } = lireLAdresseDuProjet(`https://github.com/${DEPOT_EN_VARIANTE}`, liste());
  assert.equal((await creer(liste(), { fragment })).epinglage.idDepot, ID_DEPOT);
});

test("un dépôt absent de la liste n'est « pas encore proposé », y compris avec la liste vide", () => {
  const refus = { ok: false, raison: REFUS_DE_PROJET.pasEncorePropose };
  assert.deepEqual(lireLAdresseDuProjet("https://github.com/acme/autre", liste()), refus);
  assert.deepEqual(lireLAdresseDuProjet(`https://github.com/${DEPOT}-2`, liste()), refus);
  assert.deepEqual(lireLAdresseDuProjet(`https://github.com/${DEPOT}`, []), refus);
});

test("ce qui n'est pas l'adresse d'un dépôt GitHub est refusé sans être recopié", () => {
  for (const adresse of [
    undefined,
    null,
    42,
    "",
    "bonjour",
    "https://github.com/",
    "https://github.com/pinfada",
    `https://gitlab.com/${DEPOT}`,
    `https://github.com.ailleurs.test/${DEPOT}`,
    `https://github.com@ailleurs.test/${DEPOT}`,
    `https://ailleurs.test/github.com/${DEPOT}`,
    `javascript://github.com/${DEPOT}`,
    `https://github.com/pinfada/railsbox vault`,
    `https://github.com/%70infada/railsbox-vault-essai-distribution`,
  ]) {
    assert.deepEqual(
      lireLAdresseDuProjet(adresse, liste()),
      { ok: false, raison: REFUS_DE_PROJET.adresseNonReconnue },
      String(adresse),
    );
  }
});

// --- La forme de la liste ------------------------------------------------------------------------------

test("la liste publiée a la forme exigée et ne peut pas être modifiée", () => {
  assert.deepEqual(declarerLesProjets(PROJETS_PROPOSES), PROJETS_PROPOSES);
  const projets = liste();
  assert.ok(Object.isFrozen(PROJETS_PROPOSES) && Object.isFrozen(projets));
  assert.ok(projets.every(Object.isFrozen));
});

test("une liste mal formée est refusée : nom, numéro entier positif, doublon", () => {
  for (const depot of [undefined, "", "pinfada", "a/b/c", "-a/b", "a/..", "github.com/a/b"]) {
    assert.throws(() => declarerLesProjets([{ depot, idDepot: "1" }]), /nom de dépôt invalide/);
  }
  for (const idDepot of [undefined, "", "0", "-1", "1.5", "01", "1e3", " 1", 1495612764]) {
    assert.throws(
      () => declarerLesProjets([{ depot: DEPOT, idDepot }]),
      /numéro de dépôt invalide/,
      String(idDepot),
    );
  }
  for (const doublon of [
    { depot: AUTRE_PROJET.depot, idDepot: "7" },
    { depot: "Acme/Appli", idDepot: "7" },
    { depot: "acme/autre", idDepot: AUTRE_PROJET.idDepot },
  ]) {
    assert.throws(() => declarerLesProjets([AUTRE_PROJET, doublon]), /déjà présent/);
  }
});
