// Épreuves de l'essai #597 (ADR 0067). À jouer à part :
//   node --test tools/essai-fabrication-depuis-le-coffre/essai.test.mjs
// Aucun réseau. Les constats nommés « AUJOURD'HUI » visent le code du produit, tel quel.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { verifierDistributionSignee } from "../../src/coquille/distribution-signee.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import { examinerLeDepot, identifiantDeLaSource, lireLaDesignation } from "./designation.mjs";
import {
  LISTE_D_ESSAI,
  lireLeProjet,
  refaireLeDescripteur,
  trouverDansLaListe,
  verifierLeProjet,
} from "./projet-prepare.mjs";

const [PROJET, AUTRE] = LISTE_D_ESSAI;
const sourceDe = ({ depot, idDepot }) => ({ depot, idDepot, commit: "a".repeat(40) });
const descripteurDe = (entree, version = "3.0.0") => ({
  application: { id: identifiantDeLaSource(entree.idDepot), version },
  source: sourceDe(entree),
});

/** Le produit juge `descripteur`, signé par `signataire`, pour un coffre qui attend `attendu`. */
async function jugerParLeProduit({ descripteur, signataire, attendu }) {
  const tag = `v${descripteur.application.version}`;
  const url = `https://github.com/${signataire.depot}`;
  const uri = `${url}/${WORKFLOW_APPLICATION_TIERCE}@refs/tags/${tag}`;
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const sha256 = createHash("sha256").update(octets).digest("hex");
  const communs = { emetteur: EMETTEUR_GITHUB_ACTIONS, runner: RUNNER_GITHUB_HEBERGE };
  return verifierDistributionSignee(
    {
      bundle: {},
      octets,
      racine: {},
      tag,
      epinglage: { ...communs, ...attendu, workflow: WORKFLOW_APPLICATION_TIERCE },
    },
    {
      verifierBundle: async () => ({
        ok: true,
        certificat: {
          ...communs,
          urlDepot: url,
          idDepot: signataire.idDepot,
          reference: `refs/tags/${tag}`,
          san: uri,
          buildSignerUri: uri,
        },
        sujets: [{ nom: "application.json", digest: { sha256 } }],
      }),
    },
  );
}
const preparationDe = ({ preparation, idPreparation }) => ({
  depot: preparation,
  idDepot: idPreparation,
});

test("la désignation accepte ce que l'on copie dans la barre d'adresse, et rien d'autre", () => {
  for (const texte of [
    "https://github.com/compte/projet",
    " github.com/compte/projet/ ",
    "https://github.com/compte/projet/tree/main/app?tab=readme#haut",
    "compte/projet.git",
  ]) {
    assert.deepEqual(lireLaDesignation(texte), { ok: true, depot: "compte/projet" }, texte);
  }
  for (const texte of ["", "compte", "https://exemple.org/compte/projet", "compte/..", null]) {
    assert.equal(lireLaDesignation(texte).ok, false, String(texte));
  }
});

test("l'examen refuse un dépôt absent, sans licence, ou qui n'est pas une application Rails", async () => {
  const faux =
    ({ statut = 200, licence = "MIT", verrou = "GEM\n  specs:\n    rails (8.1.0)\n" } = {}) =>
    async (adresse) => {
      if (adresse.startsWith("https://raw.")) return new Response(verrou);
      if (adresse.includes("/commits/")) return Response.json({ sha: "c".repeat(40) });
      return Response.json(
        {
          id: 101,
          full_name: PROJET.depot,
          default_branch: "main",
          size: 10,
          license: licence && { spdx_id: licence },
        },
        { status: statut },
      );
    };
  const examiner = (reponses) =>
    examinerLeDepot({ depot: PROJET.depot, recuperer: faux(reponses) });
  assert.equal((await examiner({})).ok, true);
  assert.equal((await examiner({ statut: 404 })).raison, "introuvable-ou-prive");
  assert.equal((await examiner({ statut: 403 })).raison, "github-demande-d-attendre");
  for (const licence of [null, "NOASSERTION", "GPL-3.0"]) {
    assert.equal((await examiner({ licence })).raison, "licence-non-admise");
  }
  assert.equal((await examiner({ verrou: "    railties (8.1.0)\n" })).ok, true);
  assert.equal((await examiner({ verrou: "    sinatra (4.1.0)\n" })).raison, "pas-rails");
});

test("AUJOURD'HUI : un dépôt commun à toutes les applications les rend interchangeables", async () => {
  const commun = { depot: "atelier/commun", idDepot: "900" };
  for (const entree of LISTE_D_ESSAI) {
    const descripteur = descripteurDe(entree);
    const verdict = await jugerParLeProduit({ descripteur, signataire: commun, attendu: commun });
    assert.equal(verdict.ok, true, entree.depot);
  }
});

test("AUJOURD'HUI : avec un dépôt de préparation par projet, le produit refuse l'échange", async () => {
  const juger = (signataire) =>
    jugerParLeProduit({
      descripteur: descripteurDe(signataire),
      signataire: preparationDe(signataire),
      attendu: preparationDe(PROJET),
    });
  assert.equal((await juger(PROJET)).ok, true);
  assert.equal((await juger(AUTRE)).code, "VAULT_COQUILLE_EDITEUR_INATTENDU");
  // Un dépôt de préparation supprimé puis recréé garde son nom et change de numéro.
  assert.equal((await juger({ ...PROJET, idPreparation: "999" })).raison, "idDepot");
});

test("le nom signé est comparé au projet demandé, pas seulement son numéro", () => {
  assert.equal(trouverDansLaListe("Compte/PROJET", LISTE_D_ESSAI), PROJET);
  assert.equal(trouverDansLaListe("compt/projet", LISTE_D_ESSAI), null);
  const juger = (descripteur) => verifierLeProjet({ entree: PROJET, descripteur }).raison;
  const bon = descripteurDe(PROJET);
  assert.equal(juger(bon), null);
  assert.equal(juger({ application: bon.application }), "autre-nom");
  const source = (changement) => ({ ...bon, source: { ...bon.source, ...changement } });
  assert.equal(juger(source({ depot: AUTRE.depot })), "autre-nom");
  assert.equal(juger(source({ idDepot: "303" })), "autre-depot");
  assert.equal(juger({ ...bon, application: { id: "gh-202" } }), "autre-application");
});

test("une panne ne fait jamais lire une autre adresse", async () => {
  const lues = [];
  const lire = async (preparation) => {
    lues.push(preparation);
    throw new Error("502");
  };
  const ouvrir = (depot) => lireLeProjet({ depot, liste: LISTE_D_ESSAI, lire });
  assert.equal((await ouvrir(PROJET.depot)).raison, "momentanement-injoignable");
  assert.deepEqual(lues, [PROJET.preparation]);
  assert.equal((await ouvrir("joelgaff/home-hq")).raison, "pas-encore-propose");
  assert.equal(lues.length, 1);
});

test("l'étape qui signe n'écrit ni plancher, ni système, ni commande venus de la fabrication", () => {
  const cmdline = "root=/dev/sda1 init=/opt/vault/guest-init.sh";
  const base = {
    descripteurVersion: 3,
    runtime: { version: "0.1.0" },
    rootfs: { sha256: "base" },
    boot: { cmdline },
    prefixeDesArtefacts: "/distributions/github.com/atelier/coffre-projet/",
  };
  const recu = {
    application: { id: "gh-202", version: "99.0.0", schema: "1" },
    plancher: "99.0.0",
    rootfs: { sha256: "piege" },
    boot: { cmdline: "init=/bin/sh" },
    paquet: { sha256: "paquet" },
    graine: { sha256: "graine" },
    instantane: { liaison: { rootfs: "base", cmdline } },
  };
  const refaire = (changements = {}) =>
    refaireLeDescripteur({
      recu,
      base,
      source: sourceDe(PROJET),
      schema: "20270101000000",
      version: "1.1.0",
      versionPubliee: "1.0.0",
      ...changements,
    });
  const { ok, descripteur } = refaire();
  assert.equal(ok, true);
  assert.equal("plancher" in descripteur, false);
  assert.equal(descripteur.rootfs, base.rootfs);
  assert.equal(descripteur.boot, base.boot);
  assert.deepEqual(descripteur.application, {
    id: "gh-101",
    version: "1.1.0",
    schema: "20270101000000",
  });
  assert.equal(verifierLeProjet({ entree: PROJET, descripteur }).ok, true);

  assert.equal(refaire({ plancher: "1.1.0" }).descripteur.plancher, "1.1.0");
  assert.equal(refaire({ plancher: "1.2.0" }).raison, "plancher-au-dessus-de-la-version");
  // Une relance de la même étiquette, ou d'une ancienne, après une publication.
  for (const versionPubliee of ["1.1.0", "1.2.0"]) {
    assert.equal(refaire({ versionPubliee }).raison, "version-deja-publiee");
  }
  const instantane = { liaison: { rootfs: "piege", cmdline } };
  assert.equal(refaire({ recu: { ...recu, instantane } }).raison, "instantane-d-un-autre-systeme");
});
