import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";
import { BlockJournal } from "../../src/vm/block-journal.mjs";
import { createFaultPlan } from "../../src/vm/fault-plan.mjs";
import { openMemoryVolume } from "../../src/vm/memory-block-backend.mjs";
import { BLOC_DU_DELTA, encoderLeDelta } from "../../src/vm/instantane-distribue/delta.mjs";
import {
  acquerirUnMorceau,
  demarrerAvecRepli,
  preparerLaRepriseDistribuee,
} from "../../src/vm/instantane-distribue/reprise-distribuee.mjs";

// LE REPLI (#349, ADR 0058, décision 4) : TOUT écart ou tout échec mène au boot à froid normal,
// jamais à un coffre à moitié restauré.
//
//  - un écart CONSTATÉ AVANT d'écrire (forme, liaison, empreinte, taille, delta illisible) rend un
//    motif, et le volume n'a pas reçu un octet : le boot à froid part du même montage ;
//  - un échec APRÈS avoir écrit (application du delta, restauration, crochets) lève une erreur
//    marquée `repliAFroid` : la session est fermée, et `demarrerAvecRepli` reboote à froid.

const DISQUE = 8 * BLOC_DU_DELTA;
const sha = (octets) => createHash("sha256").update(octets).digest("hex");
const hex = (c) => c.repeat(64);

const LIAISON = Object.freeze({
  rootfs: hex("a"),
  paquet: hex("b"),
  graine: hex("c"),
  libv86: hex("2"),
  wasm: hex("3"),
  kernel: hex("d"),
  initrd: hex("e"),
  bios: hex("f"),
  vgaBios: hex("1"),
  memoireOctets: 536870912,
  cmdline: "root=/dev/sda1 init=/opt/vault/guest-init.sh",
});

function distribution({ etat = new Uint8Array([1, 2, 3, 4]), corrompre = null } = {}) {
  const delta = encoderLeDelta({
    disqueOctets: DISQUE,
    blocs: new Map([[2, new Uint8Array(BLOC_DU_DELTA).fill(42)]]),
  });
  const fichiers = new Map([
    ["/a/etat.gz", gzipSync(etat)],
    ["/a/delta.gz", gzipSync(delta)],
  ]);
  const morceau = (nom, brut) => ({
    nom,
    octets: brut.byteLength,
    sha256: sha(brut),
    compression: "gzip",
    transfertOctets: fichiers.get(`/a/${nom}`).byteLength,
  });
  const instantane = {
    etat: morceau("etat.gz", etat),
    delta: morceau("delta.gz", delta),
    liaison: { ...LIAISON },
  };
  if (corrompre) corrompre(instantane);
  const recuperer = async (url) =>
    fichiers.has(url) ? new Response(fichiers.get(url)) : new Response("absent", { status: 404 });
  return { instantane, recuperer, bruts: { etat, delta } };
}

function volume() {
  return openMemoryVolume({
    name: `repli-${Math.random()}`,
    size: DISQUE,
    journal: new BlockJournal(),
    faults: createFaultPlan(),
    flushDelay: 0,
  });
}

function adaptateurDouble() {
  let arme = false;
  return { armerLaRepriseDistribuee: () => (arme = true), arme: () => arme };
}

async function preparer(options) {
  const backend = options.backend ?? volume();
  const adapter = adaptateurDouble();
  const rendu = await preparerLaRepriseDistribuee({
    instantane: options.instantane,
    presente: options.presente ?? { ...LIAISON },
    prefixe: "/a/",
    recuperer: options.recuperer,
    magasin: options.magasin,
    backend,
    adapter,
    disqueOctets: DISQUE,
  });
  return { rendu, backend, adapter };
}

test("une distribution conforme est préparée : état rendu, delta appliqué, adaptateur armé", async () => {
  const { instantane, recuperer } = distribution();
  const { rendu, backend, adapter } = await preparer({ instantane, recuperer });
  assert.equal(rendu.utilise, true);
  assert.deepEqual([...rendu.etat], [1, 2, 3, 4]);
  assert.equal((await backend.read(2 * BLOC_DU_DELTA, 1))[0], 42);
  assert.equal(adapter.arme(), true);
});

const ECARTS = [
  ["empreinte de l'état", (i) => (i.etat.sha256 = hex("0")), /empreinte/],
  ["empreinte du delta", (i) => (i.delta.sha256 = hex("0")), /empreinte/],
  ["taille de l'état", (i) => (i.etat.octets += 1), /octets/],
  ["taille transférée", (i) => (i.delta.transfertOctets += 1), /compressés/],
  ["artefact absent", (i) => (i.etat.nom = "absent.gz"), /indisponible/],
  ["liaison", (i) => (i.liaison.wasm = hex("9")), /wasm/],
  ["forme", (i) => (i.etat.compression = "zstd"), /etat/],
];

for (const [nom, corrompre, motif] of ECARTS) {
  test(`un écart (${nom}) écarte l'instantané SANS écrire un octet du volume`, async () => {
    const { instantane, recuperer } = distribution({ corrompre });
    const { rendu, backend, adapter } = await preparer({ instantane, recuperer });
    assert.equal(rendu.utilise, false);
    assert.match(rendu.motif, motif);
    assert.equal(backend.journal.counts().write ?? 0, 0, "le volume ne doit pas avoir été touché");
    assert.equal(adapter.arme(), false);
  });
}

test("un delta d'un autre disque est écarté avant toute écriture", async () => {
  const { instantane, recuperer } = distribution();
  const backend = openMemoryVolume({
    name: `repli-autre-${Math.random()}`,
    size: DISQUE,
    journal: new BlockJournal(),
    faults: createFaultPlan(),
    flushDelay: 0,
  });
  const rendu = await preparerLaRepriseDistribuee({
    instantane,
    presente: { ...LIAISON },
    prefixe: "/a/",
    recuperer,
    backend,
    adapter: adaptateurDouble(),
    disqueOctets: DISQUE * 2,
  });
  assert.equal(rendu.utilise, false);
  assert.match(rendu.motif, /disque/);
  assert.equal(backend.journal.counts().write ?? 0, 0);
});

test("un échec PENDANT l'application du delta demande le boot à froid", async () => {
  const { instantane, recuperer } = distribution();
  const backend = volume();
  backend.write = async () => {
    throw new Error("support perdu");
  };
  await assert.rejects(preparer({ instantane, recuperer, backend }), (erreur) => {
    assert.equal(erreur.repliAFroid, true);
    return true;
  });
});

test("le repli reboote À FROID après un échec marqué, et dit pourquoi", async () => {
  const appels = [];
  const rendu = await demarrerAvecRepli(async (distribue) => {
    appels.push(distribue);
    if (distribue) throw Object.assign(new Error("crochet muet"), { repliAFroid: true });
    return { demarree: true, compte: { instantane: null } };
  });
  assert.deepEqual(appels, [true, false]);
  assert.equal(rendu.demarree, true);
  assert.match(rendu.repliDistribue, /crochet muet/);
});

test("une erreur NON marquée n'est pas absorbée par le repli", async () => {
  // Le boot à froid RÉUSSIRAIT : c'est ce qui rend l'absorption observable. Une panne que le repli
  // ne sait pas réparer doit remonter, sans second boot.
  const appels = [];
  await assert.rejects(
    demarrerAvecRepli(async (distribue) => {
      appels.push(distribue);
      if (distribue) throw new Error("autre panne");
      return { demarree: true };
    }),
    /autre panne/,
  );
  assert.deepEqual(appels, [true]);
});

test("sans échec, le repli ne reboote pas", async () => {
  let appels = 0;
  const rendu = await demarrerAvecRepli(async () => {
    appels += 1;
    return { demarree: true };
  });
  assert.equal(appels, 1);
  assert.equal(rendu.repliDistribue, undefined);
});

test("état et delta servis par le magasin vérifié, sans appel réseau", async () => {
  const { instantane, bruts } = distribution();
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire() });
  for (const cle of ["etat", "delta"]) {
    await magasin.admettre({ sha256: instantane[cle].sha256, octets: bruts[cle] });
  }
  const { rendu, backend } = await preparer({
    instantane,
    magasin,
    recuperer: () => assert.fail("aucune requête réseau"),
  });
  assert.equal(rendu.utilise, true);
  assert.equal(rendu.transfereOctets, 0);
  assert.equal((await backend.read(2 * BLOC_DU_DELTA, 1))[0], 42);
});

for (const mode of ["absent", "erreur", "corrompu", "tronqué"]) {
  test(`magasin ${mode} : repli réseau avec les mêmes vérifications`, async () => {
    const { instantane, recuperer, bruts } = distribution();
    const primitives = primitivesEnMemoire();
    const magasin = creerMagasinDArtefacts({ primitives });
    for (const cle of ["etat", "delta"]) {
      if (mode === "corrompu")
        primitives.fichiers.set(instantane[cle].sha256, new Uint8Array(bruts[cle].length));
      if (mode === "tronqué")
        primitives.fichiers.set(instantane[cle].sha256, bruts[cle].subarray(1));
    }
    if (mode === "erreur")
      magasin.servir = async () => {
        throw new Error("OPFS indisponible");
      };
    const demandes = [];
    const { rendu } = await preparer({
      instantane,
      magasin,
      recuperer: async (url) => {
        demandes.push(url);
        return recuperer(url);
      },
    });
    assert.equal(rendu.utilise, true);
    assert.deepEqual(demandes.sort(), ["/a/delta.gz", "/a/etat.gz"]);
    assert.equal(
      rendu.transfereOctets,
      instantane.etat.transfertOctets + instantane.delta.transfertOctets,
    );
    instantane.etat.sha256 = hex("0");
    const refuse = await preparer({ instantane, magasin, recuperer });
    assert.equal(refuse.rendu.utilise, false);
    assert.match(refuse.rendu.motif, /^acquisition : etat.gz : empreinte/);
    assert.equal(refuse.backend.journal.counts().write ?? 0, 0);
  });
}

test(
  "état et delta sont demandés en parallèle avant toute écriture",
  { timeout: 1000 },
  async () => {
    const { instantane, recuperer } = distribution();
    const partis = Promise.withResolvers();
    const liberer = Promise.withResolvers();
    const demandes = [];
    const backend = volume();
    const enCours = preparer({
      instantane,
      backend,
      magasin: null,
      recuperer: async (url) => {
        demandes.push(url);
        if (demandes.length === 2) partis.resolve();
        await liberer.promise;
        return recuperer(url);
      },
    });
    await partis.promise;
    assert.equal(backend.journal.counts().write ?? 0, 0);
    liberer.resolve();
    assert.equal((await enCours).rendu.utilise, true);
  },
);

test("le rejet tardif du second morceau est géré après le refus du premier", async (t) => {
  const { instantane } = distribution();
  const tardif = Promise.withResolvers();
  const nonGeres = [];
  const relever = (erreur) => nonGeres.push(erreur);
  process.on("unhandledRejection", relever);
  t.after(() => process.off("unhandledRejection", relever));
  const { rendu, backend } = await preparer({
    instantane,
    recuperer: async (url) => {
      if (url.endsWith("etat.gz")) throw new Error("premier refus");
      return tardif.promise;
    },
  });
  assert.match(rendu.motif, /premier refus/);
  tardif.reject(new Error("second refus"));
  await new Promise((resoudre) => setImmediate(resoudre));
  assert.deepEqual(nonGeres, []);
  assert.equal(backend.journal.counts().write ?? 0, 0);
});

test(
  "un delta refusé annule le signal et le flux d'état en cours sans rejet non géré",
  { timeout: 1000 },
  async (t) => {
    const { instantane } = distribution();
    const etatEnLecture = Promise.withResolvers();
    const nonGeres = [];
    const relever = (erreur) => nonGeres.push(erreur);
    process.on("unhandledRejection", relever);
    t.after(() => process.off("unhandledRejection", relever));
    let signalEtat;
    let signalDelta;
    let fluxAnnule = false;
    const erreur = new Error("delta indisponible");
    const { rendu, backend } = await preparer({
      instantane,
      magasin: null,
      recuperer: async (url, { signal }) => {
        if (url.endsWith("delta.gz")) {
          signalDelta = signal;
          await etatEnLecture.promise;
          throw erreur;
        }
        signalEtat = signal;
        return new Response(
          new ReadableStream(
            {
              start(controleur) {
                signal?.addEventListener(
                  "abort",
                  () => {
                    fluxAnnule = true;
                    controleur.error(signal.reason);
                  },
                  { once: true },
                );
              },
              pull() {
                etatEnLecture.resolve();
              },
            },
            { highWaterMark: 0 },
          ),
        );
      },
    });
    await new Promise((resoudre) => setImmediate(resoudre));
    assert.equal(rendu.motif, "acquisition : delta indisponible");
    assert.ok(signalEtat instanceof AbortSignal);
    assert.equal(signalEtat, signalDelta, "les deux flux partagent l'annulation");
    assert.equal(signalEtat.aborted, true);
    assert.equal(signalEtat.reason, erreur);
    assert.equal(fluxAnnule, true);
    assert.deepEqual(nonGeres, []);
    assert.equal(backend.journal.counts().write ?? 0, 0);
  },
);

for (const depasse of [false, true]) {
  test(`le lecteur du morceau est libéré ${depasse ? "et annulé après dépassement" : "après succès"}`, async () => {
    const octets = new Uint8Array([1, 2, 3, 4]);
    let annule = false;
    const corps = new ReadableStream({
      start(controleur) {
        controleur.enqueue(octets);
        if (!depasse) controleur.close();
      },
      cancel() {
        annule = true;
      },
    });
    const acquisition = acquerirUnMorceau(
      {
        nom: "etat",
        octets: depasse ? 3 : 4,
        sha256: sha(octets),
      },
      {
        prefixe: "/a/",
        magasin: null,
        recuperer: async () => new Response(corps),
      },
    );
    if (depasse) await assert.rejects(acquisition, /plus de 3 octets/);
    else assert.deepEqual((await acquisition).octets, octets);
    assert.equal(corps.locked, false);
    assert.equal(annule, depasse);
  });
}
