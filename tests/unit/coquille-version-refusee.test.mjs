/**
 * Une version servie REFUSÉE n'arrête pas la version INSTALLÉE (#563, ADR 0059 § 3) : la lecture, la
 * décision et ce qui est publié. Le descripteur scellé et l'épinglage sont vrais ; le vérificateur
 * cryptographique est injecté, comme dans `coquille-distribution-du-demarrage.test.mjs`. Le même
 * scénario est joué dans Chromium, avec de vrais bundles, par
 * `tests/browser/distribution-refusee-version-installee.spec.mjs`.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  lireLEtatDEpinglage,
  rangerLEpinglage,
} from "../../src/coquille/distribution-du-demarrage.mjs";
import {
  distributionRefuseePubliee,
  horsConnexionPublie,
  lireLeDescripteurDuDemarrage,
  rangerLeDescripteur,
} from "../../src/coquille/hors-connexion.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../../src/coquille/identite-editeur.mjs";
import {
  constaterPourLaPage,
  lireEtPreparer,
  refusDeDemarrage,
} from "../../src/coquille/preparation-du-demarrage.mjs";
import { avantLeBootDuPaquet } from "../../src/coquille/mise-a-jour-applicative.mjs";
import { CODES_REFUS_COQUILLE as C } from "../../src/coquille/refus-de-coquille.mjs";
import { createManifest } from "../../src/vm/volume-manifest.mjs";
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
const LIEN = "#ouvrir=github.com/owner/appli";
const PREFIXE = "/distributions/github.com/owner/appli/";
const SCHEMA = "20260815120000";
const SCHEMA_PRECEDENT = "20260101000000";
const RANGE_LE = Date.UTC(2026, 11, 12, 12);
const MANIFESTE_V86 = { artifacts: [{ name: "v86.wasm", bytes: 10, sha256: "8".repeat(64) }] };
const cleDeVolume = async () => new Uint8Array(32).fill(7);

/** Une version de l'éditeur : descripteur, octets signés, et un bundle qui dit ce que la signature vaut. */
function version(numero, { plancher, idDepot = EPINGLAGE.idDepot, refus = null, precedent } = {}) {
  const descripteur = descripteurDEpreuve();
  descripteur.application = { ...descripteur.application, version: numero };
  descripteur.paquet = { ...descripteur.paquet, nom: `paquet-${numero}.ext4` };
  descripteur.prefixeDesArtefacts = PREFIXE;
  if (plancher !== undefined) descripteur.plancher = plancher;
  if (precedent !== undefined) {
    descripteur.precedent = {
      application: { ...descripteur.application, version: precedent, schema: SCHEMA_PRECEDENT },
      paquet: { ...descripteur.paquet, nom: `paquet-${precedent}.ext4` },
    };
  }
  const octets = new TextEncoder().encode(JSON.stringify(descripteur));
  const sha256 = createHash("sha256").update(octets).digest("hex");
  return {
    present: true,
    descripteur,
    octets,
    bundle: { sha256, tag: `v${numero}`, idDepot, refus },
  };
}

/** Le vérificateur injecté : il rend ce que le bundle dit, comme la vraie fonction le rend. */
async function verifierBundle({ bundle }) {
  if (bundle.refus !== null) return { ok: false, code: bundle.refus, raison: "epreuve" };
  const url = `https://github.com/${EPINGLAGE.depot}`;
  const uri = `${url}/${EPINGLAGE.workflow}@refs/tags/${bundle.tag}`;
  return {
    ok: true,
    certificat: {
      emetteur: EPINGLAGE.emetteur,
      runner: EPINGLAGE.runner,
      urlDepot: url,
      idDepot: bundle.idDepot,
      reference: `refs/tags/${bundle.tag}`,
      san: uri,
      buildSignerUri: uri,
    },
    sujets: [{ nom: "application.json", digest: { sha256: bundle.sha256 } }],
  };
}

/** Un coffre épinglé dont la version `installee` est rangée, scellée sous sa clé. */
async function coffre({ installee = version("1.1.0"), plancher = null, cle = cleDeVolume } = {}) {
  const primitives = primitivesEnMemoire();
  const reel = creerMagasinDArtefacts({ primitives });
  await rangerLEpinglage({
    magasin: reel,
    cleDeVolume,
    epinglage: EPINGLAGE,
    plancherSigne: plancher,
  });
  if (installee !== null) {
    const { descripteur, octets, bundle } = installee;
    const range = await rangerLeDescripteur({
      magasin: reel,
      cleDeVolume: cle,
      descripteur,
      manifesteV86: MANIFESTE_V86,
      complet: true,
      ...(bundle === null ? {} : { distribution: { octets, bundle } }),
      maintenant: () => RANGE_LE,
    });
    assert.equal(range, "range");
  }
  const lectures = [];
  const magasin = {
    ...reel,
    lireLeDescripteurScelle: () => (lectures.push("scelle"), reel.lireLeDescripteurScelle()),
  };
  return { magasin, primitives, lectures };
}

const manifeste = (numero, app = {}) =>
  numero === null
    ? async () => null
    : async () => ({
        app: { id: "railsbox-vault-reference", version: numero, schema: SCHEMA, ...app },
      });

const entrees = ({ magasin }, { lu, volume = "1.1.0", app, fragment = "" }) => ({
  cleDeVolume,
  nom: "application",
  fragment,
  lire: async () => lu,
  lireManifeste: manifeste(volume, app),
  distribution: { magasin, racine: { racine: "factice" }, verifierBundle },
});
const demarrer = (banc, options) =>
  lireEtPreparer({ ...entrees(banc, options), miseAJour: options.miseAJour ?? false, delaiMs: 1 });
const constater = (banc, options) =>
  constaterPourLaPage({ ...entrees(banc, options), magasin: banc.magasin });

const plancherVu = async ({ magasin }) =>
  (await lireLEtatDEpinglage({ magasin, cleDeVolume })).plancherSigne;

/** Les TROIS chemins qui lisent une version vérifiée : servie, rangée sous une refusée, hors connexion. */
function chemins(banc, lu) {
  const range = { ...lu, horsConnexion: { rangeLe: RANGE_LE, manifesteV86: MANIFESTE_V86 } };
  range.distribution = { octets: lu.octets, bundle: lu.bundle };
  delete range.octets;
  delete range.bundle;
  return [
    ["servie", lu],
    ["rangée, sous une version refusée", NON_SIGNEE],
    ["hors connexion", range],
  ].map(([nom, servi]) => ({ nom, options: { lu: servi } }));
}

/** Rien ne démarre, et c'est le refus de la version SERVIE qui est dit, au démarrage comme à la page. */
async function exigerLeSeulRefus(banc, options, code) {
  const { rendu } = await demarrer(banc, options);
  assert.equal(rendu?.demarree, false);
  assert.equal(rendu.code, code);
  const publie = await constater(banc, options);
  assert.equal(publie.issue, "refus");
  assert.equal(publie.code, code);
  assert.equal(publie.distributionRefusee, null, "dit une fois : par la conduite");
}

const REFUSEES = [
  ["non signée", { ...version("1.2.0"), bundle: null }, C.distributionNonSignee],
  ["d'un autre éditeur", version("1.2.0", { idDepot: "999" }), C.editeurInattendu],
  [
    "sous une racine dépassée",
    version("1.2.0", { refus: C.racineDeConfianceDepassee }),
    C.racineDeConfianceDepassee,
  ],
  ["sous le plancher vu", version("1.0.5"), C.applicationAnterieure],
];

for (const [cas, lu, code] of REFUSEES) {
  test(`version ${cas} : la version installée démarre, et rien de la refusée ne sert`, async (t) => {
    t.mock.method(globalThis, "fetch", () =>
      assert.fail("la version installée se lit sans réseau"),
    );
    const banc = await coffre({ plancher: "1.1.0" });
    const avant = structuredClone(banc.primitives.fichiers);
    const { rendu, lu: demarree, prepare } = await demarrer(banc, { lu });
    assert.equal(rendu, undefined);
    assert.equal(demarree.descripteur.application.version, "1.1.0");
    assert.equal(prepare.descripteur.paquet.nom, "paquet-1.1.0.ext4");
    assert.equal(prepare.migration, false);
    assert.equal(prepare.distributionRefusee, code);
    assert.deepEqual(banc.primitives.fichiers, avant, "ni descripteur, ni plancher réécrits");
    // Ce qui est publié : le refus et la version installée, jamais « hors connexion ».
    assert.equal(horsConnexionPublie(demarree), null);
    assert.deepEqual(distributionRefuseePubliee({ lu: demarree, version: "1.1.0" }), {
      code,
      version: "1.1.0",
      rangeLe: RANGE_LE,
    });
    const publie = await constater(banc, { lu });
    assert.equal(publie.issue, "ouvrir");
    assert.equal(publie.horsConnexion, null);
    assert.deepEqual(publie.distributionRefusee, { code, version: "1.1.0", rangeLe: RANGE_LE });
  });
}

test("version acceptée : rien n'est refusé, et le descripteur scellé n'est pas relu", async () => {
  const banc = await coffre();
  const { lu, prepare } = await demarrer(banc, { lu: version("1.1.0") });
  assert.equal("distributionRefusee" in prepare, false);
  assert.equal(distributionRefuseePubliee({ lu }), null);
  assert.equal((await constater(banc, { lu: version("1.1.0") })).distributionRefusee, null);
  assert.deepEqual(banc.lectures, []);
});

const [, NON_SIGNEE] = REFUSEES[0];

test("descripteur scellé absent, abîmé ou d'un autre coffre : rien ne démarre", async () => {
  await exigerLeSeulRefus(
    await coffre({ installee: null }),
    { lu: NON_SIGNEE },
    C.distributionNonSignee,
  );
  const abime = await coffre();
  const octets = Uint8Array.from(abime.primitives.fichiers.get("descripteur.scelle"));
  octets[40] ^= 1;
  abime.primitives.fichiers.set("descripteur.scelle", octets);
  await exigerLeSeulRefus(abime, { lu: NON_SIGNEE }, C.distributionNonSignee);
  const voisin = await coffre({ cle: async () => new Uint8Array(32).fill(9) });
  await exigerLeSeulRefus(voisin, { lu: NON_SIGNEE }, C.distributionNonSignee);
});

test("la version installée est REVÉRIFIÉE : sans bundle, mal signée ou d'un autre éditeur, elle ne démarre pas", async () => {
  for (const installee of [
    { ...version("1.1.0"), bundle: null },
    version("1.1.0", { refus: C.distributionNonSignee }),
    version("1.1.0", { idDepot: "999" }),
  ]) {
    await exigerLeSeulRefus(
      await coffre({ installee }),
      { lu: version("1.2.0", { refus: C.racineDeConfianceDepassee }) },
      C.racineDeConfianceDepassee,
    );
  }
});

test("version installée sous le plancher vu : rien ne démarre, le plancher ne recule pas", async () => {
  const banc = await coffre({ plancher: "1.1.5" });
  await exigerLeSeulRefus(banc, { lu: NON_SIGNEE }, C.distributionNonSignee);
  assert.equal(await plancherVu(banc), "1.1.5");
});

test("une version refusée qui RELÈVE le plancher le relève aussi pour la version installée", async () => {
  // Signée par l'éditeur, sous son propre plancher : refusée, mais son plancher vaut (ADR 0059 § 4).
  const lu = version("1.0.5", { plancher: "1.2.0" });
  const banc = await coffre();
  // Le constat de la page ne persiste rien, et juge pourtant contre le plancher relevé.
  assert.equal((await constater(banc, { lu })).issue, "refus");
  assert.equal(await plancherVu(banc), null, "la page n'écrit pas le plancher");
  const { rendu } = await demarrer(banc, { lu });
  assert.equal(rendu.code, C.applicationAnterieure);
  assert.equal(await plancherVu(banc), "1.2.0");
});

test("un plancher relevé qui ne s'ÉCRIT pas vaut quand même pour la version installée", async () => {
  const banc = await coffre();
  banc.magasin.ecrireLEpinglageScelle = async () => false;
  const { rendu } = await demarrer(banc, { lu: version("1.0.5", { plancher: "1.2.0" }) });
  assert.equal(rendu.code, C.applicationAnterieure);
});

test("un lien vers un AUTRE dépôt n'ouvre pas la version installée", async () => {
  await exigerLeSeulRefus(
    await coffre(),
    { lu: NON_SIGNEE, fragment: "#ouvrir=github.com/acme/autre" },
    C.distributionNonSignee,
  );
});

test("épinglage illisible, lien mal formé, origine en erreur : aucun repli n'est ouvert", async () => {
  const illisible = await coffre();
  illisible.primitives.fichiers.set("epinglage.scelle", Uint8Array.of(1, 2, 3));
  await exigerLeSeulRefus(illisible, { lu: NON_SIGNEE }, C.distributionNonSignee);
  const malForme = await coffre();
  await exigerLeSeulRefus(
    malForme,
    { lu: NON_SIGNEE, fragment: "#ouvrir=github.com/owner/../x" },
    C.distributionNonSignee,
  );
  const muette = await coffre();
  const { rendu } = await demarrer(muette, {
    lu: { present: false, motif: "(500)" },
    volume: null,
  });
  assert.deepEqual(rendu, { demarree: false, motif: "(500)" });
  for (const { lectures } of [illisible, malForme, muette]) assert.deepEqual(lectures, []);
});

test("hors connexion, un rangé refusé n'est pas relu une seconde fois", async () => {
  const banc = await coffre();
  const lu = {
    ...version("1.1.0"),
    horsConnexion: { rangeLe: RANGE_LE, manifesteV86: MANIFESTE_V86 },
  };
  const { rendu } = await demarrer(banc, { lu });
  assert.equal(rendu.code, C.distributionNonSignee);
  assert.deepEqual(banc.lectures, []);
});

test("coffre sans volume, ou plus récent que la version installée : le refus de la servie, jamais « hors connexion » ni « plus ancienne »", async () => {
  for (const volume of [null, "1.3.0"]) {
    await exigerLeSeulRefus(await coffre(), { lu: NON_SIGNEE, volume }, C.distributionNonSignee);
  }
});

test("mise à jour demandée : la version installée démarre, sans migration ni version refusée", async () => {
  const { rendu, prepare } = await demarrer(await coffre(), { lu: NON_SIGNEE, miseAJour: true });
  assert.equal(rendu, undefined);
  assert.equal(prepare.miseAJour, false);
  assert.equal(prepare.migration, false);
  assert.equal(prepare.descripteur.application.version, "1.1.0");
});

test("mise à jour vers la version installée, commencée ou proposée : elle reste proposée, sous son propre code", async () => {
  const reprise = {
    lu: NON_SIGNEE,
    volume: "1.0.0",
    app: { schema: "20260101000000", migration: { version: "1.1.0", schema: SCHEMA } },
  };
  const banc = await coffre();
  const publie = await constater(banc, reprise);
  assert.equal(publie.issue, "mettre-a-jour");
  assert.equal(publie.cible.version, "1.1.0", "la cible est la version vérifiée");
  assert.deepEqual(publie.distributionRefusee, {
    code: C.distributionNonSignee,
    version: "1.0.0",
    rangeLe: RANGE_LE,
  });
  const { rendu } = await demarrer(banc, reprise);
  assert.equal(rendu.demarree, false);
  assert.notEqual(rendu.code, C.distributionNonSignee, "le geste attendu est « Reprendre »");
  const { prepare } = await demarrer(banc, { ...reprise, miseAJour: true });
  assert.equal(prepare.migration, true);
  assert.equal(prepare.descripteur.application.version, "1.1.0");
});

test("migration interrompue que la version installée ne sait pas finir : son code est dit, avec le bandeau", async () => {
  const options = {
    lu: NON_SIGNEE,
    volume: "1.2.0",
    app: { schema: SCHEMA, migration: { version: "1.3.0", schema: "20261001000000" } },
  };
  const banc = await coffre();
  assert.equal((await demarrer(banc, options)).rendu.code, C.miseAJourInterrompue);
  const publie = await constater(banc, options);
  assert.equal(publie.code, C.miseAJourInterrompue);
  assert.equal(publie.distributionRefusee.code, C.distributionNonSignee);
});

test("refusDeDemarrage : un fichier qui manque à la version installée se dit par le refus de la servie", () => {
  const prepare = { dephasage: null, distributionRefusee: C.editeurInattendu };
  assert.equal(refusDeDemarrage(C.horsLigneArtefactAbsent, prepare).code, C.editeurInattendu);
  assert.equal(refusDeDemarrage(C.miseAJourInterrompue, prepare).code, C.miseAJourInterrompue);
  assert.equal(
    refusDeDemarrage(C.horsLigneArtefactAbsent, { dephasage: null }).code,
    C.horsLigneArtefactAbsent,
  );
});

test("hors connexion, le descripteur d'un dépôt du relais s'ouvre sous SON préfixe, et sous lui seul", async () => {
  const { magasin } = await coffre();
  const lire = (fragment) =>
    lireLeDescripteurDuDemarrage({
      cleDeVolume,
      magasin,
      fragment,
      distribution: true,
      recuperer: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
  const lu = await lire(LIEN);
  assert.equal(lu.present, true);
  assert.equal(lu.descripteur.prefixeDesArtefacts, PREFIXE);
  for (const autre of ["", "#ouvrir=github.com/acme/autre"]) {
    assert.equal((await lire(autre)).present, false, autre);
  }
});

// --- Le paquet RÉELLEMENT démarré (relecture de la PR #583) -------------------------------------------

test("« Plus tard » n'ouvre jamais un paquet précédent sous le PLANCHER signé, par aucun chemin", async () => {
  const installee = version("1.2.0", { precedent: "1.1.0" });
  const volume = { volume: "1.1.0", app: { schema: SCHEMA_PRECEDENT } };
  for (const plancher of ["1.2.0", "1.1.5"]) {
    const banc = await coffre({ installee, plancher });
    for (const { nom, options } of chemins(banc, installee)) {
      const constat = await constater(banc, { ...options, ...volume });
      assert.equal(constat.issue, "mettre-a-jour", nom);
      assert.equal(constat.plusTard, false, `${nom} : « Plus tard » n'est pas offert`);
      const { rendu } = await demarrer(banc, { ...options, ...volume });
      assert.equal(rendu?.demarree, false, `${nom} : le précédent ne démarre pas`);
      // La mise à jour, elle, reste possible : le courant est au-dessus du plancher.
      const { prepare } = await demarrer(banc, { ...options, ...volume, miseAJour: true });
      assert.equal(prepare.descripteur.application.version, "1.2.0", nom);
    }
  }
});

test("le plancher que le descripteur PORTE vaut aussitôt pour son propre précédent", async () => {
  const installee = version("1.2.0", { precedent: "1.1.0", plancher: "1.2.0" });
  const volume = { volume: "1.1.0", app: { schema: SCHEMA_PRECEDENT } };
  const banc = await coffre({ installee });
  for (const { nom, options } of chemins(banc, installee)) {
    assert.equal((await constater(banc, { ...options, ...volume })).plusTard, false, nom);
  }
});

test("« Plus tard » reste offert pour un précédent AU plancher, ou sans plancher", async () => {
  const installee = version("1.2.0", { precedent: "1.1.0" });
  const volume = { volume: "1.1.0", app: { schema: SCHEMA_PRECEDENT } };
  for (const plancher of ["1.1.0", null]) {
    const banc = await coffre({ installee, plancher });
    for (const { nom, options } of chemins(banc, installee)) {
      const { rendu, prepare } = await demarrer(banc, { ...options, ...volume });
      assert.equal(rendu, undefined, nom);
      assert.equal(prepare.descripteur.application.version, "1.1.0", nom);
    }
  }
});

test("une REPRISE ne se fait jamais avec une version plus ancienne que la cible inscrite", async () => {
  const installee = version("1.2.0");
  const volume = {
    volume: "1.1.0",
    app: { schema: SCHEMA_PRECEDENT, migration: { version: "1.3.0", schema: SCHEMA } },
    miseAJour: true,
  };
  const banc = await coffre({ installee });
  for (const { nom, options } of chemins(banc, installee)) {
    const { rendu } = await demarrer(banc, { ...options, ...volume });
    assert.equal(rendu?.code, C.miseAJourInterrompue, nom);
    assert.equal((await constater(banc, { ...options, ...volume })).issue, "refus", nom);
  }
});

test("l'étiquette d'un lien est exigée de la version installée, comme hors connexion", async () => {
  const installee = version("1.1.0");
  const banc = await coffre({ installee });
  const [, refusee, horsLigne] = chemins(banc, installee);
  for (const { nom, options } of [refusee, horsLigne]) {
    const demandee = await demarrer(banc, { ...options, fragment: `${LIEN}&tag=v1.1.0` });
    assert.equal(demandee.rendu, undefined, `${nom} : l'étiquette est la sienne`);
    const autre = await demarrer(banc, { ...options, fragment: `${LIEN}&tag=v1.2.0` });
    assert.equal(autre.rendu?.demarree, false, `${nom} : une autre version était demandée`);
  }
});

// Les deux scénarios EXACTS de la relecture indépendante de la PR #583.

test("relecture, 1 : le plancher RELEVÉ par la version refusée ferme aussi « Plus tard »", async () => {
  // Coffre 1.1.0, rangé 1.2.0 avec son précédent 1.1.0 ; servie : 1.0.5 signée, plancher 1.2.0.
  const banc = await coffre({ installee: version("1.2.0", { precedent: "1.1.0" }) });
  const options = {
    lu: version("1.0.5", { plancher: "1.2.0" }),
    volume: "1.1.0",
    app: { schema: SCHEMA_PRECEDENT },
  };
  const publie = await constater(banc, options);
  assert.equal(publie.issue, "mettre-a-jour", "une issue reste : la mise à jour");
  assert.equal(publie.plusTard, false);
  assert.equal((await demarrer(banc, options)).rendu.code, C.applicationNonServie);
  const { prepare } = await demarrer(banc, { ...options, miseAJour: true });
  assert.equal(prepare.descripteur.application.version, "1.2.0");
});

test("relecture, 2 : une intention n'est JAMAIS réécrite à la baisse, ni suivie par une version plus ancienne", async () => {
  // Coffre 1.0.0 (S1), migration commencée vers 1.2.0 (S2) ; la version rangée varie, au même schéma S2.
  const manifesteDuVolume = createManifest({
    runtime: { version: "0.1.0", artifact: null, minWriter: "0.1.0" },
    app: {
      id: "railsbox-vault-reference",
      version: "1.0.0",
      schema: SCHEMA_PRECEDENT,
      migration: { version: "1.2.0", schema: SCHEMA },
    },
    volumeSize: 1024 * 1024,
    volume: { id: "21282f363d444b525960676e757c838a", algorithm: "aes-256-gcm" },
  });
  for (const [rangee, attendue] of [
    ["1.0.5", null],
    ["1.1.0", null],
    ["1.2.0", []],
    ["1.3.0", ["1.3.0"]],
  ]) {
    const installee = version(rangee);
    const banc = await coffre({ installee });
    for (const { nom, options } of chemins(banc, installee)) {
      const reprise = {
        ...entrees(banc, options),
        lireManifeste: async () => manifesteDuVolume,
        miseAJour: true,
        delaiMs: 1,
      };
      const { rendu, prepare } = await lireEtPreparer(reprise);
      if (attendue === null) {
        assert.equal(rendu?.code, C.miseAJourInterrompue, `${nom}, ${rangee}`);
        assert.equal(prepare, undefined, "aucun démarrage préparé : aucune intention à écrire");
        continue;
      }
      const inscrites = [];
      const inscrire = async (_nom, { app }) => inscrites.push(app.migration.version);
      await avantLeBootDuPaquet({ nom: "application", prepare, inscrire })();
      assert.deepEqual(inscrites, attendue, `${nom}, ${rangee}`);
    }
  }
});
