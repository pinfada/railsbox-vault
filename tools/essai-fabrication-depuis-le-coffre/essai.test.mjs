// Épreuves de l'essai #597 (ADR 0067). À jouer à part :
//   node --test tools/essai-fabrication-depuis-le-coffre/essai.test.mjs
// Aucun réseau. Les constats nommés « AUJOURD'HUI » visent le code du produit, tel quel.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { verifierDistributionSignee } from "../../src/coquille/distribution-signee.mjs";
import { IDENTITE_REFERENCE, verifierPlancherSigne } from "../../src/coquille/identite-editeur.mjs";
import { examinerLeDepot, identifiantDeLaSource, lireLaDesignation } from "./designation.mjs";
import { ATELIER_D_ESSAI, verifierIdentiteAtelier } from "./identite-atelier.mjs";

const SOURCE = Object.freeze({ depot: "compte/projet", idDepot: "101" });

function certificatDeLAtelier(changements = {}) {
  const url = `https://github.com/${ATELIER_D_ESSAI.depot}`;
  const signataire = `${url}/${ATELIER_D_ESSAI.workflow}@${ATELIER_D_ESSAI.reference}`;
  return {
    emetteur: "https://token.actions.githubusercontent.com",
    runner: "github-hosted",
    urlDepot: url,
    idDepot: ATELIER_D_ESSAI.idDepot,
    reference: ATELIER_D_ESSAI.reference,
    san: signataire,
    buildSignerUri: signataire,
    ...changements,
  };
}

const descripteurDe = (source, version = "3.0.0") => ({
  application: { id: identifiantDeLaSource(source.idDepot), version },
  source: { ...source, commit: "a".repeat(40) },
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
          full_name: SOURCE.depot,
          default_branch: "main",
          size: 10,
          license: licence && { spdx_id: licence },
        },
        { status: statut },
      );
    };
  const examiner = (reponses) =>
    examinerLeDepot({ depot: SOURCE.depot, recuperer: faux(reponses) });
  assert.equal((await examiner({})).ok, true);
  assert.equal((await examiner({ statut: 404 })).raison, "introuvable-ou-prive");
  assert.equal((await examiner({ statut: 403 })).raison, "github-demande-d-attendre");
  assert.equal((await examiner({ licence: null })).raison, "licence-absente-ou-inconnue");
  assert.equal((await examiner({ licence: "NOASSERTION" })).raison, "licence-absente-ou-inconnue");
  assert.equal((await examiner({ verrou: "    railties (8.1.0)\n" })).raison, "pas-rails");
});

test("AUJOURD'HUI : un même signataire rend deux applications interchangeables avant l'installation", async () => {
  const tag = "v3.0.0";
  const uri = `https://github.com/${IDENTITE_REFERENCE.depot}/${IDENTITE_REFERENCE.workflow}@refs/tags/${tag}`;
  const certificat = certificatDeLAtelier({
    urlDepot: `https://github.com/${IDENTITE_REFERENCE.depot}`,
    idDepot: IDENTITE_REFERENCE.idDepot,
    reference: `refs/tags/${tag}`,
    san: uri,
    buildSignerUri: uri,
  });
  for (const source of [SOURCE, { depot: "pirate/projet", idDepot: "202" }]) {
    const octets = new TextEncoder().encode(JSON.stringify(descripteurDe(source)));
    const sha256 = createHash("sha256").update(octets).digest("hex");
    const verdict = await verifierDistributionSignee(
      { bundle: {}, octets, racine: {}, epinglage: IDENTITE_REFERENCE, tag },
      {
        verifierBundle: async () => ({
          ok: true,
          certificat,
          sujets: [{ nom: "application.json", digest: { sha256 } }],
        }),
      },
    );
    assert.equal(verdict.ok, true, source.depot);
  }
});

test("la règle proposée accepte l'atelier pour le dépôt épinglé, et lui seul", () => {
  const juger = (descripteur, certificat = certificatDeLAtelier()) =>
    verifierIdentiteAtelier({ certificat, descripteur, source: SOURCE });
  assert.equal(juger(descripteurDe(SOURCE)).ok, true);

  const recree = { ...SOURCE, idDepot: "303" };
  assert.equal(juger(descripteurDe(recree)).raison, "source-autre-depot");
  const melange = { ...descripteurDe(recree), source: SOURCE };
  assert.equal(juger(melange).raison, "source-autre-application");

  const signataire = certificatDeLAtelier().san;
  for (const [champ, valeur] of [
    ["idDepot", "1"],
    ["runner", "self-hosted"],
    ["reference", "refs/heads/autre"],
    ["san", signataire.replace("fabriquer.yml", "autre.yml")],
    ["buildSignerUri", `${signataire}-piege`],
  ]) {
    const verdict = juger(descripteurDe(SOURCE), certificatDeLAtelier({ [champ]: valeur }));
    assert.equal(verdict.raison, `atelier-${champ}`);
  }
});

test("le plancher signé garde son effet quand la version est le rang de la fabrication", () => {
  const juger = (version) => verifierPlancherSigne({ version, plancherVu: "41.0.0" });
  assert.equal(juger("40.0.0").ok, false);
  assert.equal(juger("42.0.0").nouveauPlancher, "41.0.0");
});
