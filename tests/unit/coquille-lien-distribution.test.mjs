/**
 * Schéma d'URL & parseur pur de la distribution signée (#347, tranche 4 ; ADR 0059 § 6 & Annexe B).
 *
 * Preuve unitaire de :
 *  1. la grammaire fermée `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` : deux clés seulement,
 *     refus de tout encodage `%`, clé inconnue, clé répétée, hôte tiers, traversal ou tag invalide,
 *     sans jamais recopier la valeur refusée ;
 *  2. la coexistence intacte avec le catalogue `#ouvrir=<id>` (#368) et les fragments sans distribution ;
 *  3. la lecture de `latest.json` quand `&tag=` est omis, le refus de toute redirection ou pointeur
 *     invalide, et la liaison stricte `prefixeDesArtefacts === "/distributions/github.com/<owner>/<repo>/"`.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  PREFIXE_RELAIS_DISTRIBUTION,
  analyserLienDeDistribution,
  estUnPrefixeDeDistribution,
  fragmentAEffacer,
  prefixeDuRelais,
  resoudreFragment,
  workflowPourLeDepot,
} from "../../src/coquille/lien-distribution.mjs";
import {
  ADRESSE_DESCRIPTEUR,
  adresseDuDescripteur,
  formeDuDescripteur,
  identifiantDuCatalogue,
  lireLeDescripteur,
  prefixeDuCatalogue,
} from "../../src/coquille/descripteur-applicatif.mjs";
import {
  WORKFLOW_APPLICATION_TIERCE,
  WORKFLOW_REFERENCE,
} from "../../src/coquille/identite-editeur.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const BUNDLE = Object.freeze({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" });

function reponseJson(
  corps,
  { status = 200, type = "basic", contentType = "application/json" } = {},
) {
  const texte = typeof corps === "string" ? corps : JSON.stringify(corps);
  const reponse = new Response(texte, { status, headers: { "Content-Type": contentType } });
  return Object.defineProperty(reponse, "type", { value: type });
}

function descripteurDeDistribution(depot, { version = "1.4.0", prefixe } = {}) {
  const base = descripteurDEpreuve();
  return {
    ...base,
    application: { ...base.application, id: "appli-tierce", version },
    prefixeDesArtefacts: prefixe ?? `${PREFIXE_RELAIS_DISTRIBUTION}${depot}/`,
  };
}

test("les JSON du relais sont bornés avant le décodage, y compris le bundle", async () => {
  const depot = "acme/appli";
  const descripteur = descripteurDeDistribution(depot);
  const fichiers = {
    "latest.json": { tag: "v1.4.0" },
    "application.json": descripteur,
    "application.json.sigstore.json": BUNDLE,
  };
  for (const [fichier, tailleMax] of [
    ["latest.json", 1024 * 1024],
    ["application.json", 1024 * 1024],
    ["application.json.sigstore.json", 2 * 1024 * 1024],
  ]) {
    const appels = [];
    const lire = (depassement) =>
      lireLeDescripteur({
        fragment: `#ouvrir=github.com/${depot}`,
        distribution: true,
        recuperer: async (chemin) => {
          const nom = chemin.split("/").at(-1);
          appels.push(nom);
          const corps = JSON.stringify(fichiers[nom]);
          return reponseJson(nom === fichier ? corps.padEnd(tailleMax + depassement) : corps);
        },
      });

    const admis = await lire(0);
    assert.equal(admis.present, true);
    assert.deepEqual(admis.bundle, BUNDLE);
    appels.length = 0;
    const refuse = await lire(1);
    assert.equal(appels.at(-1), fichier, "le relais s'arrête sur le premier fichier démesuré");
    if (fichier === "application.json.sigstore.json") {
      assert.equal(refuse.bundle, null);
    } else {
      assert.equal(refuse.present, false);
      assert.match(refuse.motif, /taille-depassee/);
    }
  }
});

// --- 1. Parseur pur ADR 0059 § 6 -----------------------------------------------------------------

test("sans fragment ou non-chaîne : absent, pas de refus", () => {
  for (const hash of ["", "#", undefined, null, 42]) {
    assert.deepEqual(analyserLienDeDistribution(hash), {
      ok: true,
      present: false,
      lien: null,
      raison: null,
    });
  }
});

test("`#ouvrir=github.com/<owner>/<repo>&tag=vX.Y.Z` et sans `&tag` : acceptés avec le workflow fixé par le produit", () => {
  const avecTag = analyserLienDeDistribution("#ouvrir=github.com/acme/mon.app_2&tag=v1.4.0");
  assert.equal(avecTag.ok, true);
  assert.equal(avecTag.present, true);
  assert.deepEqual(avecTag.lien, {
    depot: "acme/mon.app_2",
    owner: "acme",
    repo: "mon.app_2",
    tag: "v1.4.0",
    workflow: WORKFLOW_APPLICATION_TIERCE,
    prefixeRelais: "/distributions/github.com/acme/mon.app_2/",
    adresseDescripteur: "/distributions/github.com/acme/mon.app_2/application.json",
    adresseBundle: "/distributions/github.com/acme/mon.app_2/application.json.sigstore.json",
    adresseLatest: "/distributions/github.com/acme/mon.app_2/latest.json",
  });

  const sansTag = analyserLienDeDistribution("#ouvrir=github.com/acme/mon-app");
  assert.equal(sansTag.ok, true);
  assert.equal(sansTag.lien.tag, null);
  assert.equal(sansTag.lien.depot, "acme/mon-app");
  assert.equal(sansTag.lien.workflow, WORKFLOW_APPLICATION_TIERCE);

  // Ordre inversé des deux clés admises.
  const ordreInverse = analyserLienDeDistribution("#tag=v2.0.1&ouvrir=github.com/acme/mon-app");
  assert.equal(ordreInverse.ok, true);
  assert.equal(ordreInverse.lien.tag, "v2.0.1");
  assert.equal(ordreInverse.lien.depot, "acme/mon-app");

  // Application de référence : workflow fixé à `publication.yml`.
  const ref = analyserLienDeDistribution("#ouvrir=github.com/pinfada/railsbox-vault&tag=v1.0.0");
  assert.equal(ref.ok, true);
  assert.equal(ref.lien.workflow, WORKFLOW_REFERENCE);
  assert.equal(workflowPourLeDepot("pinfada/railsbox-vault"), WORKFLOW_REFERENCE);
  assert.equal(workflowPourLeDepot("acme/autre"), WORKFLOW_APPLICATION_TIERCE);

  // Bornes de longueur maximales : owner 39, repo 100.
  const maxOwner = `a${"b".repeat(37)}c`;
  const maxRepo = "r".repeat(100);
  const bornes = analyserLienDeDistribution(`#ouvrir=github.com/${maxOwner}/${maxRepo}&tag=v0.0.1`);
  assert.equal(bornes.ok, true);
  assert.equal(bornes.lien.owner, maxOwner);
  assert.equal(bornes.lien.repo, maxRepo);
});

test("grammaire fermée : tout encodage %, clé inconnue, clé répétée, hôte tiers ou valeur hors règle est refusé SANS écho", () => {
  const casInvalides = [
    ["#ouvrir=github.com/acme/app%20evil", "encodage-interdit"],
    ["#ouvrir=github.com/acme%2Fapp", "encodage-interdit"],
    ["#ouvrir=github.com/acme/app&tag=v1.0.0%00", "encodage-interdit"],
    ["#ouvrir=github.com/acme/app&workflow=autre.yml", "cle-inconnue"],
    ["#ouvrir=github.com/acme/app&origin=https://evil.test", "cle-inconnue"],
    ["#foo=bar", "cle-inconnue"],
    ["#ouvrir=github.com/acme/app&ouvrir=github.com/autre/app", "cle-repetee"],
    ["#ouvrir=github.com/acme/app&tag=v1.0.0&tag=v2.0.0", "cle-repetee"],
    ["#tag=v1.0.0", "ouvrir-absent"],
    ["#ouvrir=gitlab.com/acme/app", "hote-invalide"],
    ["#ouvrir=https://github.com/acme/app", "hote-invalide"],
    ["#ouvrir=//github.com/acme/app", "hote-invalide"],
    ["#ouvrir=github.com/acme/..", "depot-invalide"],
    ["#ouvrir=github.com/acme/.", "depot-invalide"],
    ["#ouvrir=github.com/acme/app/extra", "depot-invalide"],
    ["#ouvrir=github.com/-acme/app", "depot-invalide"],
    ["#ouvrir=github.com/acme-/app", "depot-invalide"],
    ["#ouvrir=github.com/ac_me/app", "depot-invalide"],
    [`#ouvrir=github.com/${"a".repeat(40)}/app`, "depot-invalide"],
    [`#ouvrir=github.com/acme/${"r".repeat(101)}`, "depot-invalide"],
    ["#ouvrir=github.com/acme/app&tag=1.0.0", "tag-invalide"],
    ["#ouvrir=github.com/acme/app&tag=v1.0", "tag-invalide"],
    ["#ouvrir=github.com/acme/app&tag=v01.0.0", "tag-invalide"],
    ["#ouvrir=github.com/acme/app&tag=v1.0.0-rc1", "tag-invalide"],
    ["#ouvrir=github.com/acme/app&tag=", "tag-invalide"],
    ["#ouvrir=github.com/acme/app&", "syntaxe-invalide"],
    ["#&ouvrir=github.com/acme/app", "syntaxe-invalide"],
    ["#ouvrir=github.com/acme/app&&tag=v1.0.0", "syntaxe-invalide"],
    ["#section", "syntaxe-invalide"],
    ["#ouvrir=github.com/acme/app\n", "caracteres-interdits"],
    ["#ouvrir=github.com/acme/app evil", "caracteres-interdits"],
  ];

  for (const [hash, raisonAttendue] of casInvalides) {
    const verdict = analyserLienDeDistribution(hash);
    assert.equal(verdict.ok, false, `doit refuser : ${JSON.stringify(hash)}`);
    assert.equal(verdict.present, true);
    assert.equal(verdict.lien, null);
    assert.equal(verdict.raison, raisonAttendue, `raison pour ${JSON.stringify(hash)}`);
    const serialise = JSON.stringify(verdict);
    assert.equal(
      serialise.includes("evil") || serialise.includes("gitlab") || serialise.includes("autre"),
      false,
      `aucun écho de la valeur refusée pour ${hash}`,
    );
  }
});

// --- 2. Coexistence avec le catalogue `#ouvrir=<id>` (#368) --------------------------------------

test("`resoudreFragment` distingue défaut, catalogue #368, distribution signée et refus distribution", () => {
  assert.deepEqual(resoudreFragment(""), { mode: "defaut" });
  assert.deepEqual(resoudreFragment("#section"), { mode: "defaut" });
  assert.deepEqual(resoudreFragment("#ouvrir=../evil"), { mode: "defaut" });

  assert.deepEqual(resoudreFragment("#ouvrir=ma-demo"), { mode: "catalogue", id: "ma-demo" });
  assert.equal(identifiantDuCatalogue("#ouvrir=ma-demo"), "ma-demo");
  assert.equal(adresseDuDescripteur("#ouvrir=ma-demo"), "/artifacts/ma-demo/application.json");
  assert.equal(prefixeDuCatalogue("#ouvrir=ma-demo"), "/artifacts/ma-demo/");
  assert.equal(fragmentAEffacer("#ouvrir=ma-demo"), false);

  const dist = resoudreFragment("#ouvrir=github.com/acme/appli&tag=v1.4.0");
  assert.equal(dist.mode, "distribution");
  assert.equal(dist.lien.depot, "acme/appli");
  assert.equal(dist.lien.tag, "v1.4.0");
  assert.equal(
    adresseDuDescripteur("#ouvrir=github.com/acme/appli&tag=v1.4.0"),
    "/distributions/github.com/acme/appli/application.json",
  );
  assert.equal(fragmentAEffacer("#ouvrir=github.com/acme/appli&tag=v1.4.0"), true);

  for (const mauvais of [
    "#ouvrir=github.com/acme/appli&foo=bar",
    "#ouvrir=github.com/acme/..",
    "#ouvrir=github.com/acme%2Fappli",
    "#ouvrir=github.com/acme/appli&tag=mauvais",
    "#tag=v1.0.0",
    "#ouvrir=ma-demo&tag=v1.0.0",
  ]) {
    const refuse = resoudreFragment(mauvais);
    assert.equal(refuse.mode, "refus", mauvais);
    assert.equal(fragmentAEffacer(mauvais), true, mauvais);
  }
  assert.equal(adresseDuDescripteur("#ouvrir=../evil"), ADRESSE_DESCRIPTEUR);
});

test("`estUnPrefixeDeDistribution` et `prefixeDuRelais` valident strictement le préfixe", () => {
  assert.equal(prefixeDuRelais("acme/appli"), "/distributions/github.com/acme/appli/");
  assert.equal(prefixeDuRelais("acme/.."), null);
  assert.equal(estUnPrefixeDeDistribution("/distributions/github.com/acme/appli/"), true);
  for (const mauvais of [
    "/artifacts/appli/",
    "/distributions/github.com/acme/appli",
    "/distributions/github.com/acme/appli/extra/",
    "/distributions/github.com/acme/../",
    "/distributions/github.com/acme%2Fappli/",
    "/distributions/gitlab.com/acme/appli/",
    null,
  ]) {
    assert.equal(estUnPrefixeDeDistribution(mauvais), false, String(mauvais));
  }
});

// --- 3. `formeDuDescripteur` et `lireLeDescripteur` sur distribution signée ----------------------

test("`formeDuDescripteur` n'accepte un préfixe `/distributions/...` QUE lorsqu'il est exactement attendu", () => {
  const bon = descripteurDeDistribution("acme/appli");
  // Sans préfixe attendu (descripteur ordinaire), un préfixe `/distributions/...` est REFUSÉ.
  assert.equal(formeDuDescripteur(bon).valide, false);
  // Avec le préfixe attendu exact, accepté.
  assert.deepEqual(
    formeDuDescripteur(bon, { prefixeAttendu: "/distributions/github.com/acme/appli/" }),
    { valide: true, motif: null },
  );
  // Un autre dépôt ou `/artifacts/` est REFUSÉ.
  assert.equal(
    formeDuDescripteur(descripteurDeDistribution("autre/appli"), {
      prefixeAttendu: "/distributions/github.com/acme/appli/",
    }).valide,
    false,
  );
  assert.equal(
    formeDuDescripteur(descripteurDeDistribution("acme/appli", { prefixe: "/artifacts/appli/" }), {
      prefixeAttendu: "/distributions/github.com/acme/appli/",
    }).valide,
    false,
  );
});

test("`lireLeDescripteur` avec `#ouvrir=github.com/<owner>/<repo>&tag=v1.4.0` lit descripteur + bundle sans appeler `latest.json`", async () => {
  const appels = [];
  const descripteur = descripteurDeDistribution("acme/appli", { version: "1.4.0" });
  const recuperer = async (adresse, options) => {
    appels.push({ adresse, options });
    if (adresse === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (adresse === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, { status: 404 });
  };

  const lu = await lireLeDescripteur({
    recuperer,
    fragment: "#ouvrir=github.com/acme/appli&tag=v1.4.0",
    distribution: true,
  });
  assert.equal(lu.present, true);
  assert.equal(lu.tag, "v1.4.0");
  assert.deepEqual(lu.bundle, BUNDLE);
  assert.ok(lu.octets instanceof Uint8Array);
  assert.deepEqual(
    appels.map(({ adresse }) => adresse),
    [
      "/distributions/github.com/acme/appli/application.json",
      "/distributions/github.com/acme/appli/application.json.sigstore.json",
    ],
  );
  for (const { options } of appels) {
    assert.equal(options.redirect, "manual");
    assert.equal(options.cache, "no-store");
  }
});

test("`lireLeDescripteur` sans `&tag` lit `latest.json` puis le descripteur, et refuse un pointeur invalide ou redirigé", async () => {
  const appels = [];
  const descripteur = descripteurDeDistribution("acme/appli", { version: "2.1.0" });
  const recuperer = async (adresse, options) => {
    appels.push({ adresse, options });
    if (adresse === "/distributions/github.com/acme/appli/latest.json") {
      return reponseJson({ tag: "v2.1.0" });
    }
    if (adresse === "/distributions/github.com/acme/appli/application.json") {
      return reponseJson(descripteur);
    }
    if (adresse === "/distributions/github.com/acme/appli/application.json.sigstore.json") {
      return reponseJson(BUNDLE);
    }
    return reponseJson({}, { status: 404 });
  };

  const lu = await lireLeDescripteur({
    recuperer,
    fragment: "#ouvrir=github.com/acme/appli",
    distribution: true,
  });
  assert.equal(lu.present, true);
  assert.equal(lu.tag, "v2.1.0");
  assert.deepEqual(
    appels.map(({ adresse }) => adresse),
    [
      "/distributions/github.com/acme/appli/latest.json",
      "/distributions/github.com/acme/appli/application.json",
      "/distributions/github.com/acme/appli/application.json.sigstore.json",
    ],
  );

  // Pointeur invalide, absent ou redirigé → refus sans jamais lire `application.json`.
  for (const mauvaise of [
    reponseJson({}, { status: 404 }),
    reponseJson({ tag: "pas-un-tag" }),
    reponseJson({ tag: "v1.2.3-rc1" }),
    reponseJson("pas du json"),
    reponseJson({ tag: "v2.1.0" }, { status: 302, type: "opaqueredirect" }),
    reponseJson({ tag: "v2.1.0" }, { contentType: "text/html" }),
  ]) {
    const demandes = [];
    const refus = await lireLeDescripteur({
      recuperer: async (adresse) => {
        demandes.push(adresse);
        return mauvaise;
      },
      fragment: "#ouvrir=github.com/acme/appli",
      distribution: true,
    });
    assert.equal(refus.present, false);
    assert.deepEqual(demandes, ["/distributions/github.com/acme/appli/latest.json"]);
  }
});

test("`lireLeDescripteur` avec un lien de distribution mal formé refuse SANS aucune requête réseau ni écho", async () => {
  for (const fragment of [
    "#ouvrir=github.com/acme/appli&piege=secret",
    "#ouvrir=gitlab.com/acme/secret",
    "#ouvrir=https://github.com/acme/secret",
    "#ouvrir=GitHub.com/acme/secret",
    "#ouvrir=github.com%2Facme%2Fsecret",
  ]) {
    const demandes = [];
    const lu = await lireLeDescripteur({
      recuperer: async (chemin) => {
        demandes.push(chemin);
        return new Response(null, { status: 404 });
      },
      fragment,
      distribution: true,
    });
    assert.deepEqual(demandes, [], fragment);
    assert.equal(fragmentAEffacer(fragment), true, fragment);
    assert.equal(lu.present, false);
    assert.equal(lu.refusLien, true);
    assert.equal(lu.motif.includes("piege") || lu.motif.includes("secret"), false);
  }
});
