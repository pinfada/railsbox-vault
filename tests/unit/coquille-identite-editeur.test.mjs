/**
 * Noyau pur de politique d'identité stricte et de plancher signé (#347, ADR 0059 §§ 2, 3, 4, 9).
 *
 * Ce que ces épreuves tiennent :
 *  - la liaison d'identité se fait par ÉGALITÉ STRICTE champ par champ (jamais d'expression
 *    régulière non ancrée ni de test de préfixe) ;
 *  - chaque champ (émetteur, runner, URL du dépôt, identifiant numérique du dépôt, référence
 *    `refs/tags/<tag>`, SAN, Build Signer URI, version du descripteur = tag sans `v`) est exigé ;
 *  - le plancher signé est monotone et refuse toute version inférieure (rejeu d'ancienne version) ;
 *  - les trois codes de refus typés existent au registre avec leur message et leur conduite humaine.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
  WORKFLOW_REFERENCE,
  estUnDepotValide,
  estUnIdentifiantDeDepot,
  estUnTagValide,
  formeDeLEpinglage,
  verifierIdentiteEditeur,
  verifierPlancherSigne,
} from "../../src/coquille/identite-editeur.mjs";
import {
  CODES_REFUS_COQUILLE as C,
  messageDeRefus,
} from "../../src/coquille/refus-de-coquille.mjs";
import { conduiteHumaine } from "../../src/coquille/conduites-du-parcours.mjs";

const EPINGLAGE_TIERS = Object.freeze({
  depot: "acme/mon.app",
  idDepot: "424242",
  workflow: WORKFLOW_APPLICATION_TIERCE,
  emetteur: EMETTEUR_GITHUB_ACTIONS,
  runner: RUNNER_GITHUB_HEBERGE,
});

function certificatValide(epinglage = EPINGLAGE_TIERS, tag = "v1.2.3", surcharges = {}) {
  const ref = `refs/tags/${tag}`;
  const uri = `https://github.com/${epinglage.depot}/${epinglage.workflow}@${ref}`;
  return {
    emetteur: epinglage.emetteur,
    runner: epinglage.runner,
    urlDepot: `https://github.com/${epinglage.depot}`,
    idDepot: epinglage.idDepot,
    reference: ref,
    san: uri,
    buildSignerUri: uri,
    ...surcharges,
  };
}

// --- Validation de forme ----------------------------------------------------------------------------

test("validation stricte des dépôts, identifiants numériques, tags et épinglages", () => {
  assert.equal(estUnDepotValide("pinfada/railsbox-vault"), true);
  assert.equal(estUnDepotValide("acme/mon.app_2"), true);
  for (const mauvais of ["", "sans-slash", "a/b/c", "a/.", "a/..", "a/b?x", "a/b%20c", null]) {
    assert.equal(estUnDepotValide(mauvais), false, String(mauvais));
  }
  assert.equal(estUnIdentifiantDeDepot("1343699083"), true);
  for (const mauvais of ["", "0", "0123", "abc", 123, "1".repeat(25)]) {
    assert.equal(estUnIdentifiantDeDepot(mauvais), false, String(mauvais));
  }
  assert.equal(estUnTagValide("v1.2.3"), true);
  assert.equal(estUnTagValide("v0.0.1"), true);
  for (const mauvais of ["1.2.3", "v1.2", "v1.2.3-rc1", "v01.2.3", "refs/tags/v1.2.3", null]) {
    assert.equal(estUnTagValide(mauvais), false, String(mauvais));
  }
  assert.equal(formeDeLEpinglage(IDENTITE_REFERENCE), true);
  assert.equal(formeDeLEpinglage(EPINGLAGE_TIERS), true);
  assert.equal(
    formeDeLEpinglage({ ...EPINGLAGE_TIERS, workflow: ".github/workflows/autre.yml" }),
    false,
  );
  assert.equal(formeDeLEpinglage({ ...EPINGLAGE_TIERS, runner: "self-hosted" }), false);
  assert.equal(formeDeLEpinglage({ ...EPINGLAGE_TIERS, emetteur: "https://autre.example" }), false);
});

// --- Liaison d'identité par égalité stricte ---------------------------------------------------------

test("identité conforme acceptée pour l'application de référence et pour une application tierce", () => {
  assert.deepEqual(
    verifierIdentiteEditeur({
      certificat: certificatValide(IDENTITE_REFERENCE, "v2.0.0"),
      epinglage: IDENTITE_REFERENCE,
      tag: "v2.0.0",
      versionDescripteur: "2.0.0",
    }),
    { ok: true, code: null, raison: null },
  );
  assert.deepEqual(
    verifierIdentiteEditeur({
      certificat: certificatValide(EPINGLAGE_TIERS, "v1.2.3"),
      epinglage: EPINGLAGE_TIERS,
      tag: "v1.2.3",
      versionDescripteur: "1.2.3",
    }),
    { ok: true, code: null, raison: null },
  );
  assert.equal(IDENTITE_REFERENCE.workflow, WORKFLOW_REFERENCE);
});

const CAS_NEGATIFS_IDENTITE = [
  ["autre émetteur OIDC", { emetteur: "https://evil.example" }, "emetteur"],
  ["runner auto-hébergé", { runner: "self-hosted" }, "runner"],
  ["autre dépôt", { urlDepot: "https://github.com/autre/repo" }, "urlDepot"],
  [
    "dépôt préfixe (piège match non ancré)",
    {
      urlDepot: "https://github.com/acme/mon.app-piege",
      san: "https://github.com/acme/mon.app-piege/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3",
      buildSignerUri:
        "https://github.com/acme/mon.app-piege/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3",
    },
    "urlDepot",
  ],
  [
    "point dans le nom du dépôt remplacé par un autre caractère (piège RegExp)",
    {
      urlDepot: "https://github.com/acme/monXapp",
      san: "https://github.com/acme/monXapp/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3",
      buildSignerUri:
        "https://github.com/acme/monXapp/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3",
    },
    "urlDepot",
  ],
  [
    "même nom de dépôt mais autre idDepot (dépôt supprimé puis recréé)",
    { idDepot: "999999" },
    "idDepot",
  ],
  [
    "signé depuis une branche (refs/heads/main) au lieu d'un tag",
    {
      reference: "refs/heads/main",
      san: "https://github.com/acme/mon.app/.github/workflows/ouvrir-dans-un-coffre.yml@refs/heads/main",
      buildSignerUri:
        "https://github.com/acme/mon.app/.github/workflows/ouvrir-dans-un-coffre.yml@refs/heads/main",
    },
    "reference",
  ],
  [
    "autre tag partageant le préfixe refs/tags/v1.2.3",
    {
      reference: "refs/tags/v1.2.3-piege",
      san: "https://github.com/acme/mon.app/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3-piege",
      buildSignerUri:
        "https://github.com/acme/mon.app/.github/workflows/ouvrir-dans-un-coffre.yml@refs/tags/v1.2.3-piege",
    },
    "reference",
  ],
  [
    "SAN d'un autre workflow",
    {
      san: "https://github.com/acme/mon.app/.github/workflows/autre.yml@refs/tags/v1.2.3",
    },
    "san",
  ],
  [
    "Build Signer URI (1.9) différent du SAN",
    {
      buildSignerUri:
        "https://github.com/acme/mon.app/.github/workflows/autre.yml@refs/tags/v1.2.3",
    },
    "buildSignerUri",
  ],
];

for (const [libelle, surcharges, raisonAttendue] of CAS_NEGATIFS_IDENTITE) {
  test(`identité refusée (${libelle}) → VAULT_COQUILLE_EDITEUR_INATTENDU`, () => {
    const verdict = verifierIdentiteEditeur({
      certificat: certificatValide(EPINGLAGE_TIERS, "v1.2.3", surcharges),
      epinglage: EPINGLAGE_TIERS,
      tag: "v1.2.3",
      versionDescripteur: "1.2.3",
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.code, C.editeurInattendu);
    assert.equal(verdict.raison, raisonAttendue);
  });
}

test("version du descripteur différente du tag (sans `v`) → VAULT_COQUILLE_EDITEUR_INATTENDU", () => {
  const verdict = verifierIdentiteEditeur({
    certificat: certificatValide(EPINGLAGE_TIERS, "v2.0.0"),
    epinglage: EPINGLAGE_TIERS,
    tag: "v2.0.0",
    versionDescripteur: "1.0.0",
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, C.editeurInattendu);
  assert.equal(verdict.raison, "version-tag");
});

test("entrées invalides (épinglage, tag ou certificat absent) → refusées fermées", () => {
  assert.equal(
    verifierIdentiteEditeur({
      certificat: null,
      epinglage: EPINGLAGE_TIERS,
      tag: "v1.2.3",
      versionDescripteur: "1.2.3",
    }).ok,
    false,
  );
  assert.equal(
    verifierIdentiteEditeur({
      certificat: certificatValide(),
      epinglage: null,
      tag: "v1.2.3",
      versionDescripteur: "1.2.3",
    }).ok,
    false,
  );
  assert.equal(
    verifierIdentiteEditeur({
      certificat: certificatValide(),
      epinglage: EPINGLAGE_TIERS,
      tag: "main",
      versionDescripteur: "1.2.3",
    }).ok,
    false,
  );
});

// --- Plancher signé (anti-rejeu / révocation par l'auteur) ------------------------------------------

test("plancher signé : accepte version ≥ plancher, calcule le maximum monotone, refuse version < plancher", () => {
  assert.deepEqual(
    verifierPlancherSigne({ version: "1.4.0", plancherVu: null, plancherDescripteur: null }),
    { ok: true, code: null, raison: null, nouveauPlancher: null },
  );
  assert.deepEqual(
    verifierPlancherSigne({ version: "1.4.1", plancherVu: "1.4.0", plancherDescripteur: "1.4.1" }),
    { ok: true, code: null, raison: null, nouveauPlancher: "1.4.1" },
  );
  // Le plancher ne baisse jamais même si un descripteur annonce un plancher plus bas.
  assert.deepEqual(
    verifierPlancherSigne({ version: "1.5.0", plancherVu: "1.4.1", plancherDescripteur: "1.2.0" }),
    { ok: true, code: null, raison: null, nouveauPlancher: "1.4.1" },
  );
  // Une ancienne version signée (rejeu) sous le plancher vu est refusée.
  const rejeu = verifierPlancherSigne({
    version: "1.4.0",
    plancherVu: "1.4.1",
    plancherDescripteur: "1.0.0",
  });
  assert.equal(rejeu.ok, false);
  assert.equal(rejeu.code, C.applicationAnterieure);
  assert.equal(rejeu.raison, "version-sous-plancher");

  // Une version inférieure au propre plancher de son descripteur est aussi refusée.
  const autoRevoquee = verifierPlancherSigne({
    version: "1.4.0",
    plancherVu: null,
    plancherDescripteur: "1.4.1",
  });
  assert.equal(autoRevoquee.ok, false);
  assert.equal(autoRevoquee.code, C.applicationAnterieure);
});

test("plancher signé : versions malformées refusées fermées", () => {
  assert.equal(verifierPlancherSigne({ version: "pas-semver", plancherVu: null }).ok, false);
  assert.equal(verifierPlancherSigne({ version: "1.0.0", plancherVu: "mauvais" }).ok, false);
  assert.equal(
    verifierPlancherSigne({ version: "1.0.0", plancherVu: null, plancherDescripteur: "mauvais" })
      .ok,
    false,
  );
});

// --- Codes de refus et conduites humaines -----------------------------------------------------------

test("les trois nouveaux codes de refus sont au registre avec leur message et leur conduite humaine", () => {
  for (const code of [C.distributionNonSignee, C.editeurInattendu, C.racineDeConfianceDepassee]) {
    assert.ok(typeof code === "string" && code.startsWith("VAULT_COQUILLE_"), String(code));
    assert.ok(messageDeRefus(code).length > 20, code);
    const conduite = conduiteHumaine(code);
    assert.ok(conduite.length > 20, code);
    assert.doesNotMatch(conduite, /détail technique/, `${code} utilise la conduite générique`);
  }
});
