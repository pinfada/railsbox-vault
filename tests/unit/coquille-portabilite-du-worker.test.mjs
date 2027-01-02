/**
 * SAUVEGARDER, RESTAURER, RÉVOQUER EN URGENCE — le module du Worker de confiance, TEL QU'IL EST
 * SERVI, sur un magasin en mémoire (#207, ADR 0039).
 *
 * `public/portabilite-du-worker.mjs` est chargé sous Node par le crochet de résolution de
 * `coquille-relais-du-worker.test.mjs` ; seules ses primitives de SUPPORT sont remplacées, par un
 * magasin où les modules réels de `src/vm/` écrivent et relisent. Ce que ces épreuves ne mesurent
 * pas — l'OPFS, le clonage d'un `File` par `postMessage`, la CSP — relève de
 * `tests/browser/coquille-portabilite.spec.mjs` et du scénario de bout en bout.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

registerHooks({
  resolve(specifier, context, suivant) {
    if (specifier.startsWith("/src/")) {
      return suivant(pathToFileURL(join(RACINE, specifier)).href, context);
    }
    return suivant(specifier, context);
  },
});

const { brancherLaPortabilite, ouvrirLeDisque, PRIMITIVES_OPFS } =
  await import("../../public/portabilite-du-worker.mjs");
const { TYPES_PRIVILEGIES } = await import("../../src/coquille/contrat-de-messages.mjs");
const { CODES_REFUS_COQUILLE } = await import("../../src/coquille/refus-de-coquille.mjs");
const { ETATS_DU_VOLUME } = await import("../../src/coquille/etat-de-la-coquille.mjs");
const { FICHIER_DE_SAUVEGARDE } = await import("../../src/coquille/portabilite-du-coffre.mjs");
const { IDENTIFIANT_DU_COFFRE, IDENTIFIANT_DU_VOLUME_COQUILLE } =
  await import("../../src/coquille/identites-du-coffre.mjs");
const { lireEtPreparer } = await import("../../src/coquille/preparation-du-demarrage.mjs");
const { manifestSidecarName } = await import("../../src/vm/opfs-sync-access.mjs");
const { manifesteAvecIntention, parseManifest, serializeManifest } =
  await import("../../src/vm/volume-manifest.mjs");
const { ARCHIVE_ERROR_CODES } = await import("../../src/vm/archive-errors.mjs");
const { STORAGE_ERROR_CODES } = await import("../../src/vm/storage-errors.mjs");
const { PAGE_OCTETS } = await import("../../src/vm/enveloppe/fichier-enveloppe.mjs");
const { SECTOR_SIZE } = await import("../../src/vm/block-geometry.mjs");
const { derivateurRecuperation } =
  await import("../../src/vm/derivation/derivateur-recuperation.mjs");
const { ajouterEmplacement, inventorierEnveloppe, ouvrirEnveloppe } =
  await import("../../src/vm/enveloppe-de-cle.mjs");
const { TYPES_KEK } = await import("../../src/vm/enveloppe/identite-enveloppe.mjs");
const { openOpfsVolume } = await import("../../src/vm/opfs-block-backend.mjs");
const { voisinsDunVolume } = await import("../../src/vm/opfs-sync-access.mjs");
const { creerMoyenDeRecuperation } = await import("../../src/vm/moyen-de-recuperation.mjs");
const { construireEnveloppeDeRecuperation } =
  await import("../../src/vm/enveloppe-de-recuperation.mjs");
const { ouvrirVolumeBrut } = await import("../../src/vm/opfs-volume-brut.mjs");
const { createOpfsArchiveSink } = await import("../../src/vm/opfs-archive-sink.mjs");
const { backendSource, writeArchive } = await import("../../src/vm/volume-export.mjs");
const A = await import("./support-archive-recuperation.mjs");
const { suiteDOctets } = await import("./support-enveloppe-double.mjs");
const {
  KEK,
  MOTIF_DE_RAILS,
  OCTETS_DU_DISQUE,
  installerLeDisque,
  magasin,
  poserLEnveloppe,
  poserLeVolumeCoquille,
  primitivesDe,
  supportDe,
  descripteurDEpreuve,
} = await import("./support-coffre-de-la-coquille.mjs");

/** Un Worker de confiance réduit à ce que le module emploie : son état, ses réponses. */
function workerSur(
  banc,
  {
    etat = ETATS_DU_VOLUME.ouvert,
    kek = KEK,
    application = null,
    primitives = null,
    eprouves = banc.eprouves ?? [],
    identifiantEmplacement = null,
    vider = async () => {},
  } = {},
) {
  const reponses = [];
  const interne = {
    etat,
    kek,
    application,
    barrieres: 0,
    version: null,
    revocation: null,
    eprouves,
    identifiantEmplacement,
  };
  const arrets = [];
  const portabilite = brancherLaPortabilite({
    interne,
    support: () => supportDe(banc, "coquille"),
    cleDeVolume: async () => (await import("./support-coffre-de-la-coquille.mjs")).DEK.slice(),
    enBattant: (_correlation, geste) => geste(),
    repondre: (type, correlation, corps) => reponses.push({ type, correlation, corps }),
    repondreAvecArchive: (type, correlation, corps) => reponses.push({ type, correlation, corps }),
    arreterLApplication: async () => {
      arrets.push("arret");
      interne.application = null;
    },
    oublierLeMoyenRetenu: () => {},
    exigerUnVolumeAtteignable: () => {},
    vider,
    primitives: primitives ?? primitivesDe(banc, { ouvrirLeDisque }),
  });
  return { portabilite, interne, reponses, arrets };
}

test("une lecture refusée par le support remonte son erreur sans se faire passer pour une absence", async () => {
  for (const lire of [PRIMITIVES_OPFS.lireEnTete, PRIMITIVES_OPFS.lireVoisin]) {
    // Ces primitives refusent hors d'un Worker. Leur appelant doit recevoir ce refus typé.
    await assert.rejects(lire("application.manifest"), { code: STORAGE_ERROR_CODES.unsupported });
  }
});

/** Une COUPURE : ce qu'une fermeture d'onglet fait d'un geste, au rang choisi. */
function coupure() {
  return Object.assign(new Error("COUPURE"), { code: "COUPURE" });
}

/**
 * Les primitives du banc, dont `retirer` suit l'ordre du support réel (`removeOpfsVolume` : les
 * voisins, puis le volume) et se COUPE au `rang`-ième fichier retiré.
 */
function primitivesCoupeesAuRetrait(banc, rang) {
  const base = primitivesDe(banc, { ouvrirLeDisque });
  let retraits = 0;
  return {
    ...base,
    async retirer(nom) {
      for (const fichier of [...voisinsDunVolume(nom), nom]) {
        retraits += 1;
        if (retraits === rang) throw coupure();
        await banc.retirer(fichier);
      }
    },
  };
}

/** Une restauration réelle, COUPÉE juste avant le manifeste : l'état que la réparation reprend. */
async function restaurationCoupeeAvantLeManifeste(banc, archive) {
  const base = primitivesDe(banc, { ouvrirLeDisque });
  const primitives = {
    ...base,
    cibleDImport: (nom) => ({
      ...base.cibleDImport(nom),
      commitManifest: async () => {
        throw coupure();
      },
    }),
  };
  const worker = workerSur(banc, { etat: ETATS_DU_VOLUME.verrouille, kek: null, primitives });
  const erreur = await echec(
    worker.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "coupee"),
  );
  assert.equal(erreur.code, "COUPURE");
  assert.equal(await worker.portabilite.constater(), "restauration-interrompue");
}

/** Un coffre complet de cette version, ouvert : disque, enveloppe, récupération, petit volume. */
async function coffreOuvert() {
  const banc = magasin();
  await installerLeDisque(banc);
  const { code } = await poserLEnveloppe(banc);
  await poserLeVolumeCoquille(banc, IDENTIFIANT_DU_VOLUME_COQUILLE);
  return { banc, code };
}

async function sauvegarde(worker) {
  await worker.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "c1");
  return worker.reponses.at(-1).corps;
}

async function echec(promesse) {
  return promesse.then(
    () => assert.fail("le geste devait être refusé"),
    (erreur) => erreur,
  );
}

/** La KEK que le CODE dérive, sur l'enveloppe que ce magasin porte. */
async function kekDuCode(banc, code) {
  const inventaire = await inventorierEnveloppe({
    support: supportDe(banc, "coquille"),
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
  });
  const emplacement = inventaire.emplacements.find((e) => e.typeKek === TYPES_KEK.recuperation);
  return derivateurRecuperation().deriver({
    parametres: emplacement.parametres,
    identite: {
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      identifiantEmplacement: emplacement.identifiantEmplacement,
    },
    geste: { code },
  });
}

/** Ouvre le disque restauré PAR LE CODE, et rend un secteur relu. */
async function relireParLeCode(banc, code) {
  const support = supportDe(banc, "coquille");
  const kek = await kekDuCode(banc, code);
  const ouverte = await ouvrirEnveloppe({ support, identifiantVolume: IDENTIFIANT_DU_COFFRE, kek });
  const backend = await openOpfsVolume({
    name: "application",
    size: OCTETS_DU_DISQUE,
    cle: ouverte.dek,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    openHandle: banc.store.openHandle,
  });
  try {
    return await backend.read(5 * SECTOR_SIZE, SECTOR_SIZE);
  } finally {
    await backend.close();
  }
}

test("SAUVEGARDER rend un File, sa taille, son empreinte et la cohérence déclarée", async () => {
  const { banc } = await coffreOuvert();
  const worker = workerSur(banc, { application: { fermer: async () => null } });
  const rendu = await sauvegarde(worker);

  assert.equal(worker.reponses.at(-1).type, TYPES_PRIVILEGIES.sauvegarderReponse);
  assert.equal(rendu.archive.constructor.name, "File");
  assert.equal(rendu.archive.size, rendu.taille);
  assert.match(rendu.empreinte, /^[0-9a-f]{64}$/);
  assert.equal(rendu.coherence.kind, "handle-exclusif");
  assert.equal(rendu.recuperationEmportee, true);
  // Le point de contrôle : l'application tournait, elle a été arrêtée AVANT la lecture.
  assert.equal(rendu.applicationArretee, true);
  assert.deepEqual(worker.arrets, ["arret"]);
});

test("SAUVEGARDER puis RESTAURER ailleurs : le disque de Rails se relit, ouvert par le CODE", async () => {
  const { banc, code } = await coffreOuvert();
  const rendu = await sauvegarde(workerSur(banc));

  const ailleurs = magasin();
  const destination = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  await destination.portabilite.servir(
    TYPES_PRIVILEGIES.restaurer,
    { archive: rendu.archive },
    "r1",
  );
  const restauree = destination.reponses.at(-1);

  assert.equal(restauree.type, TYPES_PRIVILEGIES.restaurerReponse);
  assert.equal(restauree.corps.restauree, true);
  assert.equal(restauree.corps.reparee, false);
  assert.equal(restauree.corps.empreinte, restauree.corps.empreinteRelue);
  assert.equal(restauree.corps.etat, ETATS_DU_VOLUME.verrouille);
  assert.equal(restauree.corps.volumeCoquille, "a-naitre");
  // L'enveloppe est posée LÀ OÙ le Worker la lit, et nulle part à côté du disque.
  assert.equal((await ailleurs.stat("coquille.cles")).present, true);
  assert.equal((await ailleurs.stat("application.cles")).present, false);

  const secteur = await relireParLeCode(ailleurs, code);
  assert.ok(
    secteur.every((octet) => octet === MOTIF_DE_RAILS),
    "le disque restauré ne relit pas Rails",
  );
});

test("une migration COMMENCÉE survit à la sauvegarde et à la restauration : une version sous sa cible ne la reprend pas (#583)", async () => {
  // Coffre 1.0.0 (S1), intention 1.2.0 (S2), restauré là où le descripteur rangé est une 1.1.0 de schéma S2.
  const S2 = "20261001000000";
  const { banc } = await coffreOuvert();
  const fichier = manifestSidecarName("application");
  const cible = { version: "1.2.0", schema: S2 };
  const commence = manifesteAvecIntention(parseManifest(banc.lire(fichier)), cible);
  await banc.ecrire(fichier, serializeManifest(commence));
  const { archive } = await sauvegarde(workerSur(banc));
  const neuf = magasin();
  const ailleurs = workerSur(neuf, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  await ailleurs.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "c2");
  const restaure = parseManifest(neuf.lire(fichier));
  assert.deepEqual(restaure.app.migration, cible, "l'intention est dans la sauvegarde");

  const reprendre = (version) => {
    const descripteur = descripteurDEpreuve();
    descripteur.application = { ...descripteur.application, version, schema: S2 };
    return lireEtPreparer({
      cleDeVolume: async () => new Uint8Array(32),
      nom: "application",
      miseAJour: true,
      delaiMs: 1,
      lire: async () => ({ present: true, descripteur, horsConnexion: { rangeLe: 1 } }),
      lireManifeste: async () => restaure,
      distribution: { magasin: null },
    });
  };
  assert.equal((await reprendre("1.1.0")).rendu?.code, CODES_REFUS_COQUILLE.miseAJourInterrompue);
  assert.equal((await reprendre("1.2.0")).prepare.migration, true);
});

test("une archive ALTÉRÉE et une archive TRONQUÉE sont refusées, chacune sous son code, sans rien écrire", async () => {
  const { banc } = await coffreOuvert();
  const rendu = await sauvegarde(workerSur(banc));
  const octets = new Uint8Array(await rendu.archive.arrayBuffer());

  const alteree = octets.slice();
  // Un octet du CONTENU, juste après l'en-tête JSON : la page de récupération, en queue, reste intacte.
  const debutDuContenu = 12 + new DataView(octets.buffer).getUint32(8, false);
  alteree[debutDuContenu + 100] ^= 0x01;
  const tronquee = octets.slice(0, octets.byteLength - 512);

  for (const [fichier, code] of [
    [new File([alteree], "a"), ARCHIVE_ERROR_CODES.digestMismatch],
    [new File([tronquee], "t"), ARCHIVE_ERROR_CODES.truncated],
  ]) {
    const ailleurs = magasin();
    const destination = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
    const erreur = await echec(
      destination.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: fichier }, "r"),
    );
    assert.equal(erreur.code, code);
    for (const nom of ["application", "application.manifest", "coquille.cles"]) {
      assert.equal((await ailleurs.stat(nom)).present, false, `${nom} a été écrit malgré le refus`);
    }
  }
});

test("RESTAURER vide l'adresse applicative une fois, après tous les refus et avant d'écrire (#603)", async () => {
  const { banc } = await coffreOuvert();
  const { archive } = await sauvegarde(workerSur(banc));
  const octets = new Uint8Array(await archive.arrayBuffer());
  const alteree = octets.slice();
  alteree[12 + new DataView(octets.buffer).getUint32(8, false) + 100] ^= 0x01;
  const ailleurs = magasin();
  const fichiers = async () => {
    const tous = ["application", "application.manifest", "coquille.cles"];
    return (await Promise.all(tous.map((nom) => ailleurs.stat(nom)))).filter((un) => un.present);
  };
  const vidages = [];
  let vide = false;
  const vider = async () => {
    vidages.push(await fichiers());
    assert.equal(ailleurs.store.isOpen("coquille"), true, "le verrou est tenu pendant le vidage");
    if (!vide) throw Object.assign(new Error("non vide"), { code: "NON_VIDE" });
  };
  const w = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null, vider });
  const restaurer = (fichier) =>
    w.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: fichier }, "r");

  assert.equal(
    (await echec(restaurer(new File([alteree], "a")))).code,
    ARCHIVE_ERROR_CODES.digestMismatch,
  );
  assert.deepEqual(vidages, [], "une archive abîmée ne fait rien vider");

  assert.equal((await echec(restaurer(archive))).code, "NON_VIDE");
  assert.deepEqual(vidages, [[]], "rien n'est écrit avant le vidage");
  assert.deepEqual(
    await fichiers(),
    [],
    "un vidage manqué ne laisse aucun coffre à moitié restauré",
  );
  assert.equal(ailleurs.store.isOpen("coquille"), false, "le verrou est rendu");

  vide = true;
  await restaurer(archive);
  assert.equal(w.reponses.at(-1).corps.restauree, true);
  assert.equal((await echec(restaurer(archive))).code, CODES_REFUS_COQUILLE.emplacementOccupe);
  assert.equal(vidages.length, 2, "une place prise ne fait rien vider");
});

test("on ne restaure JAMAIS par-dessus un coffre, ouvert ou non", async () => {
  const { banc } = await coffreOuvert();
  const rendu = await sauvegarde(workerSur(banc));

  const ouvert = workerSur(banc);
  const surOuvert = await echec(
    ouvert.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: rendu.archive }, "r"),
  );
  assert.equal(surOuvert.code, CODES_REFUS_COQUILLE.emplacementOccupe);

  const verrouille = workerSur(banc, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  const surVerrouille = await echec(
    verrouille.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: rendu.archive }, "r"),
  );
  assert.equal(surVerrouille.code, CODES_REFUS_COQUILLE.emplacementOccupe);
});

test("une restauration COUPÉE avant le manifeste se RÉPARE par le même geste", async () => {
  const { banc, code } = await coffreOuvert();
  const rendu = await sauvegarde(workerSur(banc));

  const ailleurs = magasin();
  const premiere = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  await premiere.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: rendu.archive }, "r1");
  // La coupure : le manifeste n'a jamais été inscrit.
  await ailleurs.retirer("application.manifest");
  assert.equal(
    await premiere.portabilite.constater(),
    "restauration-interrompue",
    "une page de récupération à côté d'un disque sans manifeste est une restauration coupée",
  );

  const reprise = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  await reprise.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: rendu.archive }, "r2");
  assert.equal(reprise.reponses.at(-1).corps.reparee, true);
  const secteur = await relireParLeCode(ailleurs, code);
  assert.ok(secteur.every((octet) => octet === MOTIF_DE_RAILS));
});

test("#584 une reprise refusée conserve le disque, les clés, l'engagement et le stockage applicatif", async (t) => {
  const { banc, code } = await coffreOuvert();
  const { archive } = await sauvegarde(workerSur(banc));
  const octets = new Uint8Array(await archive.arrayBuffer());
  octets[octets.length - 1] ^= 1;
  const alteree = new File([octets], "abimee.rbvault");

  for (const [motif, refus, cles] of [
    ["archive", ARCHIVE_ERROR_CODES.recuperationAlteree, "entières"],
    ["manifeste", "VAULT_IMPORT_TARGET_NOT_EMPTY", "courtes"],
    ["quota", "VAULT_IMPORT_SPACE_INSUFFICIENT", "courtes"],
    ["vidage avec disque seul", CODES_REFUS_COQUILLE.effacementNonServi, "absentes"],
    ["vidage avec clés courtes", CODES_REFUS_COQUILLE.effacementNonServi, "courtes"],
  ]) {
    await t.test(motif, async () => {
      const ailleurs = magasin();
      await restaurationCoupeeAvantLeManifeste(ailleurs, archive);
      if (cles === "absentes") await ailleurs.retirer("coquille.cles");
      if (cles === "courtes") await ailleurs.ecrire("coquille.cles", Uint8Array.of(1));
      const fichiers = [
        "application",
        "application.manifest",
        "application.engagement",
        "coquille.cles",
      ];
      const relever = () => fichiers.map((nom) => ailleurs.lire(nom));
      const avant = relever();
      const manifesteTardif = Uint8Array.of(1);
      const base = primitivesDe(ailleurs, { ouvrirLeDisque });
      let vidages = 0;
      const reprise = workerSur(ailleurs, {
        etat: ETATS_DU_VOLUME.verrouille,
        kek: null,
        primitives: {
          ...base,
          cibleDImport(nom) {
            const cible = base.cibleDImport(nom);
            return {
              ...cible,
              async inspect() {
                // Le voisin apparaît après le constat sous verrou et avant la lecture de la cible.
                if (motif === "manifeste") {
                  await ailleurs.ecrire("application.manifest", manifesteTardif);
                }
                return cible.inspect();
              },
            };
          },
          budget: () =>
            motif === "quota"
              ? {
                  reserve: async () => ({
                    state: "insuffisant",
                    available: 0,
                    sufficient: false,
                  }),
                }
              : null,
        },
        vider: async () => {
          vidages += 1;
          assert.deepEqual(relever(), avant, "le vidage est demandé avant le retrait");
          throw Object.assign(new Error("vidage refusé"), {
            code: CODES_REFUS_COQUILLE.effacementNonServi,
          });
        },
      });
      await assert.rejects(
        reprise.portabilite.servir(
          TYPES_PRIVILEGIES.restaurer,
          { archive: motif === "archive" ? alteree : archive },
          "refus",
        ),
        { code: refus },
      );
      const attendu =
        motif === "manifeste" ? [avant[0], manifesteTardif, ...avant.slice(2)] : avant;
      assert.deepEqual(relever(), attendu, "le refus doit conserver les octets présents");
      assert.equal(vidages, motif.startsWith("vidage") ? 1 : 0);

      if (motif === "manifeste") return;
      const suite = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
      await suite.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "reprise");
      assert.equal(suite.reponses.at(-1).corps.reparee, true);
      assert.ok((await relireParLeCode(ailleurs, code)).every((octet) => octet === MOTIF_DE_RAILS));
    });
  }
});

test("#587 chaque coupure laisse un emplacement reprenable ou un coffre déjà complet", async (t) => {
  const { banc } = await coffreOuvert();
  const { archive } = await sauvegarde(workerSur(banc));
  const alteree = new Uint8Array(await archive.arrayBuffer());
  alteree[alteree.length - 1] ^= 1;
  const mauvaise = new File([alteree], "abimee.rbvault");

  for (const phase of [
    "disque",
    "avant les clés",
    "clés vides",
    "clés à un octet",
    "première page des clés seule",
    "engagement",
    "manifeste vide",
    "manifeste complet",
  ]) {
    await t.test(phase, async () => {
      const ailleurs = magasin();
      const base = primitivesDe(ailleurs, { ouvrirLeDisque });
      const primitives = {
        ...base,
        async ecrireVoisin(nom, octets) {
          const longueurs = {
            "avant les clés": null,
            "clés vides": 0,
            "clés à un octet": 1,
            "première page des clés seule": PAGE_OCTETS,
          };
          if (!Object.hasOwn(longueurs, phase)) return base.ecrireVoisin(nom, octets);
          if (longueurs[phase] !== null) {
            await base.ecrireVoisin(nom, octets.subarray(0, longueurs[phase]));
          }
          throw coupure();
        },
        cibleDImport(nom) {
          const cible = base.cibleDImport(nom);
          return {
            ...cible,
            async open(options) {
              const disque = await cible.open(options);
              if (phase !== "disque") return disque;
              return {
                ...disque,
                async write(debut, octets) {
                  await disque.write(debut, octets.subarray(0, 512));
                  throw coupure();
                },
              };
            },
            async commitEngagement(octets) {
              if (phase !== "engagement") return cible.commitEngagement(octets);
              await ailleurs.ecrire("application.engagement", octets.subarray(0, 1));
              throw coupure();
            },
            async commitManifest(octets) {
              if (phase === "manifeste vide") {
                await ailleurs.ecrire("application.manifest", new Uint8Array(0));
              } else {
                await cible.commitManifest(octets);
              }
              throw coupure();
            },
          };
        },
      };
      const verrouille = { etat: ETATS_DU_VOLUME.verrouille, kek: null };
      const lancer = (worker, fichier) =>
        worker.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: fichier }, "r");
      await assert.rejects(lancer(workerSur(ailleurs, { ...verrouille, primitives }), archive), {
        code: "COUPURE",
      });

      const noms = [
        "application",
        "application.manifest",
        "application.engagement",
        "coquille.cles",
      ];
      const relever = () => noms.map((nom) => ailleurs.lire(nom));
      const avant = relever();
      const reprise = workerSur(ailleurs, verrouille);
      if (phase === "clés vides") {
        assert.deepEqual(await ailleurs.stat("coquille.cles"), { present: true, size: 0 });
      }
      if (phase === "manifeste complet") {
        assert.equal(await reprise.portabilite.constater(), "coffre");
        for (const fichier of [mauvaise, archive]) {
          await assert.rejects(lancer(reprise, fichier), {
            code: CODES_REFUS_COQUILLE.emplacementOccupe,
          });
        }
        assert.deepEqual(relever(), avant);
        return;
      }

      assert.equal(await reprise.portabilite.constater(), "restauration-interrompue");
      await assert.rejects(lancer(reprise, mauvaise), {
        code: ARCHIVE_ERROR_CODES.recuperationAlteree,
      });
      assert.deepEqual(relever(), avant);
      await lancer(reprise, archive);
      assert.equal(reprise.reponses.at(-1).corps.reparee, true);
      assert.equal(await reprise.portabilite.constater(), "coffre");
    });
  }
});

test("#587 la reprise accepte une sauvegarde plus ancienne ou plus récente du même coffre", async (t) => {
  const { banc, code } = await coffreOuvert();
  const ancienne = await sauvegarde(workerSur(banc));
  const ecrireUnSecteur = async (octet) => {
    const disque = await openOpfsVolume({
      name: "application",
      cle: A.DEK.slice(),
      identifiantVolume: IDENTIFIANT_DU_COFFRE,
      openHandle: banc.store.openHandle,
    });
    try {
      await disque.write(5 * SECTOR_SIZE, new Uint8Array(SECTOR_SIZE).fill(octet));
      await disque.flush();
    } finally {
      await disque.close();
    }
  };
  await ecrireUnSecteur(0x66);
  const coupee = await sauvegarde(workerSur(banc));
  await ecrireUnSecteur(0x77);
  const recente = await sauvegarde(workerSur(banc));

  for (const [nom, sauvegardeDeReprise, octet] of [
    ["plus ancienne", ancienne, MOTIF_DE_RAILS],
    ["plus récente", recente, 0x77],
  ]) {
    await t.test(nom, async () => {
      const ailleurs = magasin();
      await restaurationCoupeeAvantLeManifeste(ailleurs, coupee.archive);
      const reprise = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
      await reprise.portabilite.servir(
        TYPES_PRIVILEGIES.restaurer,
        { archive: sauvegardeDeReprise.archive },
        "reprise",
      );
      assert.equal(reprise.reponses.at(-1).corps.reparee, true);
      assert.deepEqual(
        await relireParLeCode(ailleurs, code),
        new Uint8Array(SECTOR_SIZE).fill(octet),
      );
    });
  }
});

test("une RÉPARATION coupée à CHAQUE rang ne laisse jamais un coffre sans disque, et le même geste la reprend", async () => {
  // Revue de la PR #208, constat 3 : la réparation retirait `application` puis `coquille`. Coupée
  // entre les deux, elle laissait l'enveloppe du domaine `recuperation` SANS disque — un « coffre »
  // que le code ouvrait, et sur lequel la restauration était ensuite refusée.
  const { banc, code } = await coffreOuvert();
  const { archive } = await sauvegarde(workerSur(banc));
  let rangsCoupes = 0;

  for (let rang = 1; rang < 100; rang += 1) {
    const ailleurs = magasin();
    await restaurationCoupeeAvantLeManifeste(ailleurs, archive);
    await ailleurs.ecrire("coquille.cles", Uint8Array.of(1));
    const abimee = new File([archive.slice(0, -1)], "tronquee.rbvault");
    const reparation = workerSur(ailleurs, {
      etat: ETATS_DU_VOLUME.verrouille,
      kek: null,
      primitives: primitivesCoupeesAuRetrait(ailleurs, rang),
    });
    const erreur = await reparation.portabilite
      .servir(TYPES_PRIVILEGIES.restaurer, { archive }, `r${rang}`)
      .then(
        () => null,
        (e) => e,
      );
    if (erreur === null) break;
    rangsCoupes += 1;
    assert.equal(erreur.code, "COUPURE");

    const etat = await reparation.portabilite.constater();
    assert.ok(
      etat === "restauration-interrompue" || etat === "vide",
      `rang ${rang} : la réparation coupée laisse l'état « ${etat} »`,
    );
    const reprise = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
    const noms = ["application", "application.manifest", "application.engagement", "coquille.cles"];
    const relever = () => noms.map((nom) => ailleurs.lire(nom));
    const avant = relever();
    await assert.rejects(
      reprise.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: abimee }, `refus${rang}`),
    );
    assert.deepEqual(relever(), avant, `rang ${rang} : le refus laisse les restes en place`);
    await reprise.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, `reprise${rang}`);
    assert.equal(reprise.reponses.at(-1).corps.restauree, true, `rang ${rang}`);
    const secteur = await relireParLeCode(ailleurs, code);
    assert.ok(
      secteur.every((octet) => octet === MOTIF_DE_RAILS),
      `rang ${rang} : le disque repris ne relit pas Rails`,
    );
  }
  // Les voisins de `coquille` et ceux d'`application`, plus le fichier d'`application` : chaque retrait
  // est coupé une fois. Le fichier `coquille` n'est plus RETIRÉ — la restauration le tient (#311, C5) :
  // il est vidé par son handle, après ses voisins, ce qui ne se coupe pas par `retirer`.
  assert.equal(
    rangsCoupes,
    voisinsDunVolume("coquille").length + 1 + voisinsDunVolume("application").length,
  );
});

/**
 * Une archive COHÉRENTE d'un AUTRE volume : identifiant tiré, sa propre page de récupération. Toutes
 * les gardes de `importArchive` l'acceptent — c'est l'identité du COFFRE qu'elle ne porte pas.
 */
async function archiveDUnAutreVolume() {
  const source = A.magasin();
  const pose = await A.poserVolume(source, { nom: "etranger", identifiantVolume: A.VOLUME_A });
  const recovery = await construireEnveloppeDeRecuperation({
    support: pose.support,
    identifiantVolume: A.VOLUME_A,
    kek: A.KEK,
  });
  const manifest = A.descripteurDeManifeste(A.VOLUME_A);
  return ecrireUneArchive(source, { nom: "etranger", manifest, recovery });
}

/** Écrit une archive sans passer par le Worker : ce qu'une version antérieure a pu laisser. */
async function ecrireUneArchive({ store }, { nom, manifest, recovery }) {
  const brut = await ouvrirVolumeBrut({ name: nom, openHandle: store.openHandle });
  const handle = await store.openHandle("sortie");
  try {
    await writeArchive({
      source: backendSource(brut),
      sink: createOpfsArchiveSink(handle, { volume: "sortie" }),
      manifest,
      consistency: { kind: "handle-exclusif", detail: "épreuve" },
      cle: A.DEK.slice(),
      recovery,
    });
    handle.flush();
  } finally {
    handle.close();
    await brut.close();
  }
  return new File([store.snapshot("sortie")], `${nom}.rbvault`);
}

test("une archive d'un AUTRE coffre est refusée AVANT tout octet écrit, et l'emplacement reste vide", async () => {
  // Revue de la PR #208, constat 5 : elle était « restaurée », puis l'emplacement était muré sous
  // `VAULT_COQUILLE_COFFRE_ANTERIEUR`, dont la conduite ne décrivait pas la cause.
  const archive = await archiveDUnAutreVolume();
  const ailleurs = magasin();
  const destination = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  const erreur = await echec(
    destination.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "r"),
  );
  assert.equal(erreur.code, "VAULT_COQUILLE_ARCHIVE_D_UN_AUTRE_COFFRE");
  for (const nom of [
    "application",
    "application.manifest",
    "application.engagement",
    "coquille.cles",
  ]) {
    assert.equal((await ailleurs.stat(nom)).present, false, `${nom} a été écrit malgré le refus`);
  }
  assert.equal(await destination.portabilite.constater(), "vide");
  assert.equal(destination.reponses.length, 0, "aucune réponse de restauration");
});

test("un coffre restauré, SERVI, dont le manifeste se perd n'est jamais réparé : ses écritures survivent", async () => {
  // Revue de la PR #208, constat 6 : il était pris pour une restauration coupée, et « le même
  // geste » effaçait tout ce qui avait été écrit depuis la restauration.
  const { banc, code } = await coffreOuvert();
  const { archive } = await sauvegarde(workerSur(banc));
  const ailleurs = magasin();
  const premiere = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  await premiere.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "r1");

  // Le coffre sert : ouvert par le code, le volume `coquille` naît, Rails écrit sur le disque.
  const kek = await kekDuCode(ailleurs, code);
  const ouverte = await ouvrirEnveloppe({
    support: supportDe(ailleurs, "coquille"),
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek,
  });
  const disque = await openOpfsVolume({
    name: "application",
    size: OCTETS_DU_DISQUE,
    cle: ouverte.dek,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    openHandle: ailleurs.store.openHandle,
  });
  await disque.write(5 * SECTOR_SIZE, new Uint8Array(SECTOR_SIZE).fill(0x77));
  await disque.flush();
  await disque.close();
  await poserLeVolumeCoquille(ailleurs, IDENTIFIANT_DU_VOLUME_COQUILLE);
  // Puis le manifeste se perd : un effacement partiel, une extension, un support.
  await ailleurs.retirer("application.manifest");

  const reprise = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  assert.equal(await reprise.portabilite.constater(), "coffre-servi-sans-manifeste");
  const erreur = await echec(
    reprise.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "r2"),
  );
  assert.equal(erreur.code, CODES_REFUS_COQUILLE.coffreServiSansManifeste);

  const relu = await openOpfsVolume({
    name: "application",
    size: OCTETS_DU_DISQUE,
    cle: ouverte.dek,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    openHandle: ailleurs.store.openHandle,
  });
  try {
    const secteur = await relu.read(5 * SECTOR_SIZE, SECTOR_SIZE);
    assert.ok(
      secteur.every((octet) => octet === 0x77),
      "l'écriture postérieure a été effacée",
    );
  } finally {
    await relu.close();
  }
});

test("une archive SANS récupération, laissée par une version antérieure, est refusée AVANT toute écriture", async () => {
  const banc = magasin();
  await installerLeDisque(banc);
  const manifest = parseManifest(banc.lire(manifestSidecarName("application")));
  const archive = await ecrireUneArchive(banc, { nom: "application", manifest, recovery: null });

  const ailleurs = magasin();
  const destination = workerSur(ailleurs, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  const erreur = await echec(
    destination.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "r"),
  );
  assert.equal(erreur.code, CODES_REFUS_COQUILLE.archiveSansRecuperation);
  assert.equal((await ailleurs.stat("application")).present, false);
});

/** Un refus de sauvegarder : le code rendu, et la preuve que rien n'a été arrêté ni écrit. */
async function refusDeSauvegarder(banc, options = {}) {
  const worker = workerSur(banc, { application: { fermer: async () => null }, ...options });
  const erreur = await echec(
    worker.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "sans-code"),
  );
  assert.deepEqual(worker.arrets, [], "l'application n'est pas arrêtée");
  assert.deepEqual(worker.reponses, [], "aucune archive rendue");
  assert.equal((await banc.stat(FICHIER_DE_SAUVEGARDE)).present, false, "aucun octet écrit");
  return erreur.code;
}

test("#609 : sans code, ou avec un code affiché mais jamais ressaisi, la sauvegarde est refusée avant tout", async () => {
  const sansCode = magasin();
  await installerLeDisque(sansCode);
  await poserLEnveloppe(sansCode, { avecRecuperation: false });
  assert.equal(await refusDeSauvegarder(sansCode), CODES_REFUS_COQUILLE.sauvegardeSansCode);

  const { banc } = await coffreOuvert();
  assert.equal(
    await refusDeSauvegarder(banc, { eprouves: [] }),
    CODES_REFUS_COQUILLE.sauvegardeSansCode,
  );
});

test("#609 : un code perdu puis renouvelé, et une révocation, exigent de vérifier le code QUI RESTE", async () => {
  const { banc } = await coffreOuvert();
  const support = supportDe(banc, "coquille");
  const [perdu] = banc.eprouves;
  const nouveau = await creerMoyenDeRecuperation({
    support,
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK,
  });
  // Ni l'ancien ni le nouveau n'ont été ressaisis : afficher un second code ne vérifie rien.
  assert.equal(
    await refusDeSauvegarder(banc, { eprouves: [] }),
    CODES_REFUS_COQUILLE.sauvegardeSansCode,
  );
  const verifie = workerSur(banc, { eprouves: [nouveau.identifiantEmplacement] });
  assert.equal((await sauvegarde(verifie)).recuperationEmportee, true);

  // Ouvert par la PHRASE, le coffre révoque les deux codes : les preuves tombent avec eux.
  const eprouves = [perdu, nouveau.identifiantEmplacement];
  await workerSur(banc).portabilite.servir(TYPES_PRIVILEGIES.revoquerEnUrgence, {}, "v");
  assert.equal(
    await refusDeSauvegarder(banc, { eprouves }),
    CODES_REFUS_COQUILLE.sauvegardeSansCode,
  );
});

test("#609 : ouvert PAR LE CODE, le coffre se sauvegarde même si la preuve n'a pas pu être inscrite ; par la phrase, non", async () => {
  const { banc } = await coffreOuvert();
  const { emplacements } = await inventorierEnveloppe({
    support: supportDe(banc, "coquille"),
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
  });
  const phrase = emplacements.find((e) => e.typeKek !== TYPES_KEK.recuperation);
  assert.equal(
    await refusDeSauvegarder(banc, {
      eprouves: [],
      identifiantEmplacement: phrase.identifiantEmplacement,
    }),
    CODES_REFUS_COQUILLE.sauvegardeSansCode,
  );
  const parLeCode = workerSur(banc, { eprouves: [], identifiantEmplacement: banc.eprouves[0] });
  assert.equal((await sauvegarde(parLeCode)).recuperationEmportee, true);
});

test("SAUVEGARDER exige un coffre ouvert ET une application installée", async () => {
  const { banc } = await coffreOuvert();
  const verrouille = workerSur(banc, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  assert.equal(
    (await echec(verrouille.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "s"))).code,
    CODES_REFUS_COQUILLE.volumeVerrouille,
  );

  const sansDisque = magasin();
  await poserLEnveloppe(sansDisque);
  const vide = workerSur(sansDisque);
  assert.equal(
    (await echec(vide.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "s"))).code,
    CODES_REFUS_COQUILLE.applicationNonInstallee,
  );
});

test("RÉVOQUER EN URGENCE garde l'emplacement qui a ouvert, et dit ce qui a été retiré", async () => {
  const { banc } = await coffreOuvert();
  const autreKek = suiteDOctets(0x40, 32);
  await ajouterEmplacement({
    support: supportDe(banc, "coquille"),
    identifiantVolume: IDENTIFIANT_DU_COFFRE,
    kek: KEK,
    kekNouvelle: autreKek,
  });
  const worker = workerSur(banc);
  await worker.portabilite.servir(TYPES_PRIVILEGIES.revoquerEnUrgence, {}, "v1");
  const bilan = worker.reponses.at(-1).corps;

  assert.equal(worker.reponses.at(-1).type, TYPES_PRIVILEGIES.revoquerEnUrgenceReponse);
  assert.equal(bilan.nombreRetires, 2);
  assert.equal(bilan.nombreRestants, 1);
  assert.equal(bilan.retires.recuperation, 1);
  const publie = Object.fromEntries(
    Object.entries(bilan).filter(([champ]) => champ !== "etat" && champ !== "barrieres"),
  );
  assert.deepEqual(worker.interne.revocation, publie);
  assert.equal(worker.interne.version, bilan.versionEnveloppe);
  // Aucun identifiant d'emplacement, aucun octet : des noms et des nombres.
  assert.doesNotMatch(JSON.stringify(bilan), /[0-9a-f]{32}/);

  // La KEK retirée n'ouvre plus rien ; celle de la session ouvre encore.
  const support = supportDe(banc, "coquille");
  await assert.rejects(
    ouvrirEnveloppe({ support, identifiantVolume: IDENTIFIANT_DU_COFFRE, kek: autreKek }),
  );
  await ouvrirEnveloppe({ support, identifiantVolume: IDENTIFIANT_DU_COFFRE, kek: KEK });
});

test("aucune COPIE de sauvegarde ne survit au geste qui l'a créée, qu'il aboutisse ou échoue", async () => {
  // Revue de la PR #208, constat 4 : `coquille-sauvegarde` restait dans l'OPFS « jusqu'à la
  // sauvegarde suivante », et survivait à la révocation d'urgence.
  const { banc } = await coffreOuvert();
  const rendu = await sauvegarde(workerSur(banc));
  assert.equal((await banc.stat(FICHIER_DE_SAUVEGARDE)).present, false, "copie après succès");
  // L'archive rendue ne dépend pas de la copie retirée : elle se relit entière.
  assert.equal((await rendu.archive.arrayBuffer()).byteLength, rendu.taille);

  const base = primitivesDe(banc, { ouvrirLeDisque });
  const coupeeEnEcrivant = workerSur(banc, {
    primitives: {
      ...base,
      async ouvrirLePuits(nom) {
        const ouvert = await base.ouvrirLePuits(nom);
        let blocs = 0;
        const { puits } = ouvert;
        return {
          ...ouvert,
          puits: {
            get offset() {
              return puits.offset;
            },
            async write(octets) {
              blocs += 1;
              if (blocs === 2) throw coupure();
              return puits.write(octets);
            },
          },
        };
      },
    },
  });
  const erreur = await echec(
    coupeeEnEcrivant.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "s2"),
  );
  assert.equal(erreur.code, "COUPURE");
  assert.equal((await banc.stat(FICHIER_DE_SAUVEGARDE)).present, false, "copie après échec");
});

test("une copie RÉSIDUELLE est retirée par la révocation d'urgence : le code révoqué n'ouvre plus rien", async () => {
  const { banc, code } = await coffreOuvert();
  // La coupure entre la copie et son retrait — l'onglet fermé à cet instant — laisse un résidu.
  const base = primitivesDe(banc, { ouvrirLeDisque });
  let retraitsDeLaCopie = 0;
  const coupeeAuRetrait = workerSur(banc, {
    primitives: {
      ...base,
      async retirer(nom) {
        if (nom === FICHIER_DE_SAUVEGARDE) {
          retraitsDeLaCopie += 1;
          if (retraitsDeLaCopie === 2) throw coupure();
        }
        return base.retirer(nom);
      },
    },
  });
  await coupeeAuRetrait.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "s").catch(() => {});
  assert.equal((await banc.stat(FICHIER_DE_SAUVEGARDE)).present, true, "le résidu est posé");

  // Ouvert par la PHRASE, le coffre révoque tout sauf elle : le code est retiré, ET le résidu.
  const worker = workerSur(banc);
  await worker.portabilite.servir(TYPES_PRIVILEGIES.revoquerEnUrgence, {}, "v");
  const bilan = worker.reponses.at(-1).corps;
  assert.equal(bilan.retires.recuperation, 1);
  assert.equal(bilan.copieDeSauvegardeRetiree, true);
  assert.equal((await banc.stat(FICHIER_DE_SAUVEGARDE)).present, false, "le résidu survit");

  // Le code révoqué n'ouvre rien de ce que l'appareil porte encore.
  await assert.rejects(relireParLeCode(banc, code));
});

test("portabilité et second boot pendant un geste LONG sont refusés, jamais mis en attente (#215)", async () => {
  const { portabilite } = workerSur(magasin());
  assert.equal(portabilite.refusALArrivee(TYPES_PRIVILEGIES.revoquerEnUrgence), null);
  const sortir = portabilite.entrer(TYPES_PRIVILEGIES.application);
  for (const type of [
    TYPES_PRIVILEGIES.application,
    TYPES_PRIVILEGIES.reprendreInstallation,
    TYPES_PRIVILEGIES.revoquerEnUrgence,
    TYPES_PRIVILEGIES.sauvegarder,
    TYPES_PRIVILEGIES.restaurer,
  ]) {
    assert.equal(portabilite.refusALArrivee(type), CODES_REFUS_COQUILLE.gesteEnCours);
  }
  // Le verrouillage a sa propre garde, contrairement au second démarrage.
  assert.equal(portabilite.refusALArrivee(TYPES_PRIVILEGIES.fermeture), null);
  sortir();
  assert.equal(portabilite.refusALArrivee(TYPES_PRIVILEGIES.application), null);
  assert.equal(portabilite.refusALArrivee(TYPES_PRIVILEGIES.revoquerEnUrgence), null);
});

test("un coffre ANTÉRIEUR est refusé par la sauvegarde comme par la restauration", async () => {
  const banc = magasin();
  await poserLEnveloppe(banc);
  await poserLeVolumeCoquille(banc, IDENTIFIANT_DU_COFFRE);
  const worker = workerSur(banc);
  assert.equal(await worker.portabilite.constater(), "anterieur");
  assert.equal(
    (await echec(worker.portabilite.servir(TYPES_PRIVILEGIES.sauvegarder, {}, "s"))).code,
    CODES_REFUS_COQUILLE.coffreAnterieur,
  );
  const verrouille = workerSur(banc, { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  const archive = new File([new Uint8Array(16)], "x");
  assert.equal(
    (await echec(verrouille.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive }, "r")))
      .code,
    CODES_REFUS_COQUILLE.coffreAnterieur,
  );
});

test("la restauration refuse un objet DÉGUISÉ en File, avant de rien lire (revue #208, constat 8)", async () => {
  const destination = workerSur(magasin(), { etat: ETATS_DU_VOLUME.verrouille, kek: null });
  const lu = [];
  const deguise = {
    constructor: { name: "File" },
    size: 64,
    slice: (...bornes) => {
      lu.push(bornes);
      return new Blob([new Uint8Array(64)]);
    },
  };
  const erreur = await echec(
    destination.portabilite.servir(TYPES_PRIVILEGIES.restaurer, { archive: deguise }, "r"),
  );
  assert.equal(erreur.code, CODES_REFUS_COQUILLE.messageMalforme);
  assert.deepEqual(lu, [], "l'objet déguisé a été lu");
});
