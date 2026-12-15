/**
 * Le TÉLÉCHARGEMENT ANTICIPÉ (#348) et le VERROU des artefacts.
 *
 * Exigé ici : rien n'est demandé au réseau sans magasin, sans stockage, sans place pour TOUT ranger,
 * quand tout y est déjà, ou quand une autre acquisition tient le verrou ; seuls les artefacts absents
 * sont demandés, et l'échec de l'un n'arrête pas les suivants ; ce qui est rangé l'est vérifié, et
 * l'étape 4 le sert sans rien redemander. Le boot attend le verrou, le dit, et ne l'attend pas sans fin.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { acquerirUnMorceau } from "../../src/vm/instantane-distribue/reprise-distribuee.mjs";

import { ouvrirLeMagasinOpfs } from "../../src/vm/magasin-opfs.mjs";
import { creerMagasinDArtefacts } from "../../src/vm/magasin-d-artefacts.mjs";
import { loadRuntime } from "../../src/vm/acquisition-des-artefacts.mjs";
import {
  ISSUES_DU_PRECHARGEMENT as ISSUES,
  prechargerLesArtefacts,
  prechargerLeRuntime,
} from "../../src/vm/prechargement-des-artefacts.mjs";
import {
  NOM_DU_VERROU_DES_ARTEFACTS,
  siLeVerrouEstLibre,
  sousLeVerrouDesArtefacts,
} from "../../src/vm/verrou-des-artefacts.mjs";
import { PHASES_DU_BOOT, phaseDuBoot, poserLaPhase } from "../../src/vm/phase-du-boot.mjs";
import { adresseDe } from "../../src/v86-adresses.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";

const empreinteDe = (octets) => createHash("sha256").update(octets).digest("hex");
const octetsDe = (taille, motif) => new Uint8Array(taille).fill(motif);

const OCTETS = Object.freeze({
  wasm: octetsDe(64, 1),
  bios: octetsDe(32, 2),
  vgaBios: octetsDe(16, 3),
  kernel: octetsDe(48, 4),
  initrd: octetsDe(80, 5),
  rootfs: octetsDe(4096, 6),
  paquet: octetsDe(2048, 7),
});
const pin = (nom) => ({ sha256: empreinteDe(OCTETS[nom]), octets: OCTETS[nom].byteLength });
/** Le wasm est à l'adresse que son manifeste lui donne ; les autres, sous leur nom. */
const URL_DE = (nom) =>
  nom === "wasm" ? adresseDe("v86.wasm", pin("wasm").sha256) : `/artefacts/${nom}`;
const NOM_A_L_ADRESSE = new Map(Object.keys(OCTETS).map((nom) => [URL_DE(nom), nom]));

const MANIFESTE = {
  artifacts: [{ name: "v86.wasm", sha256: pin("wasm").sha256, bytes: OCTETS.wasm.byteLength }],
};

function runtimeDEpreuve() {
  const morceau = (nom) => ({ url: URL_DE(nom), ...pin(nom), compression: null });
  return {
    manifesteV86: MANIFESTE,
    wasm: URL_DE("wasm"),
    bios: URL_DE("bios"),
    vgaBios: URL_DE("vgaBios"),
    kernel: URL_DE("kernel"),
    initrd: URL_DE("initrd"),
    empreintes: {
      bios: pin("bios"),
      vgaBios: pin("vgaBios"),
      kernel: pin("kernel"),
      initrd: pin("initrd"),
    },
    disqueSysteme: { rootfs: morceau("rootfs"), paquet: morceau("paquet") },
  };
}

/** Un `fetch` d'épreuve : il sert OCTETS, compte chaque demande, et refuse ce qu'on lui nomme. */
function origine({ refuses = [] } = {}) {
  const demandes = [];
  const recuperer = async (url) => {
    const nom = NOM_A_L_ADRESSE.get(String(url)) ?? String(url);
    demandes.push(nom);
    if (refuses.includes(nom) || OCTETS[nom] === undefined) {
      return new Response("interdit", { status: 403 });
    }
    return new Response(OCTETS[nom], { status: 200 });
  };
  return { recuperer, demandes };
}

/** Un gestionnaire de verrous d'épreuve : exclusif, avec `ifAvailable` et `signal`. */
function verrousDEpreuve() {
  const tenus = new Set();
  const attentes = [];
  const liberer = (nom) => {
    tenus.delete(nom);
    const suivante = attentes.findIndex((attente) => attente.nom === nom);
    if (suivante >= 0) attentes.splice(suivante, 1)[0].accorder();
  };
  return {
    tenus,
    async request(nom, options, rappel) {
      if (tenus.has(nom)) {
        if (options.ifAvailable) return rappel(null);
        await new Promise((accorder, refuser) => {
          const attente = { nom, accorder };
          attentes.push(attente);
          options.signal?.addEventListener("abort", () => {
            attentes.splice(attentes.indexOf(attente), 1);
            refuser(options.signal.reason);
          });
        });
      }
      tenus.add(nom);
      try {
        return await rappel({ name: nom });
      } finally {
        liberer(nom);
      }
    },
  };
}

function magasinDEpreuve({ peutAdmettre = async () => true } = {}) {
  const magasin = creerMagasinDArtefacts({ primitives: primitivesEnMemoire(), peutAdmettre });
  // La rétention est celle de `magasin-opfs.mjs` : elle ne joue aucun rôle ici.
  return { ...magasin, retenir: async () => [] };
}

/** L'acquisition de l'étape 4 (`loadRuntime`), sous un `fetch` global d'épreuve. */
async function acquerirALEtape4(magasin, reseau) {
  const avant = globalThis.fetch;
  globalThis.fetch = reseau.recuperer;
  try {
    return await loadRuntime(runtimeDEpreuve(), { magasin });
  } finally {
    globalThis.fetch = avant;
  }
}

const precharger = (options) =>
  prechargerLesArtefacts({
    runtime: runtimeDEpreuve(),
    manifeste: MANIFESTE,
    peutAdmettre: async () => true,
    verrous: verrousDEpreuve(),
    ...options,
  });

for (const lecture of ["contient", "peutAdmettre"]) {
  test(
    `l'annulation libère le verrou pendant une lecture ${lecture} bloquée`,
    { timeout: 1_000 },
    async () => {
      const verrous = verrousDEpreuve();
      const signalement = Promise.withResolvers();
      const bloquee = Promise.withResolvers();
      const lire = () => {
        signalement.resolve();
        return bloquee.promise;
      };
      const controleur = new AbortController();
      const reseau = origine();
      const magasin = magasinDEpreuve();
      const enCours = precharger({
        magasin: lecture === "contient" ? { ...magasin, contient: lire } : magasin,
        peutAdmettre: lecture === "peutAdmettre" ? lire : async () => true,
        recuperer: reseau.recuperer,
        verrous,
        signal: controleur.signal,
      });
      await signalement.promise;
      assert.ok(verrous.tenus.has(NOM_DU_VERROU_DES_ARTEFACTS));
      controleur.abort();
      await assert.rejects(enCours, { name: "AbortError" });
      assert.equal(verrous.tenus.size, 0);
      bloquee.resolve(lecture === "peutAdmettre");
      assert.deepEqual(reseau.demandes, []);
    },
  );
}

test("les sept artefacts sont demandés une fois, vérifiés et rangés ; l'étape 4 les SERT sans rien redemander", async () => {
  const magasin = magasinDEpreuve();
  const avant = origine();
  const bilan = await precharger({ magasin, recuperer: avant.recuperer });
  assert.equal(bilan.issue, ISSUES.fait);
  assert.deepEqual(Object.values(bilan.artefacts), Array(7).fill("admis"));
  assert.deepEqual(avant.demandes.sort(), Object.keys(OCTETS).sort());

  const etape4 = origine();
  const acquis = await acquerirALEtape4(magasin, etape4);
  assert.deepEqual(etape4.demandes, [], "l'étape 4 ne demande rien au réseau");
  assert.equal(acquis.reserveComplete, true, "tout est servi par le magasin");
  assert.deepEqual(Object.values(acquis.petitsArtefacts), Array(5).fill("servi"));
  assert.deepEqual(acquis.disqueSysteme.magasin, { rootfs: "servi", paquet: "servi" });
  assert.equal(acquis.transferredBytes, 0);
});

test("tout est déjà au magasin : rien n'est demandé au réseau", async () => {
  const magasin = magasinDEpreuve();
  await precharger({ magasin, recuperer: origine().recuperer });
  const ensuite = origine();
  assert.deepEqual(await precharger({ magasin, recuperer: ensuite.recuperer }), {
    issue: ISSUES.dejaPresent,
  });
  assert.deepEqual(ensuite.demandes, []);
});

test("une préparation INACHEVÉE reprend : seuls les absents sont demandés", async () => {
  const magasin = magasinDEpreuve();
  const coupee = origine({ refuses: ["rootfs", "paquet"] });
  const premier = await precharger({ magasin, recuperer: coupee.recuperer });
  assert.equal(premier.artefacts.rootfs, "echec", "l'échec de l'un n'arrête pas les autres");
  assert.equal(premier.artefacts.paquet, "echec");
  assert.equal(premier.artefacts.initrd, "admis");
  const reprise = origine();
  const second = await precharger({ magasin, recuperer: reprise.recuperer });
  assert.deepEqual(reprise.demandes.sort(), ["paquet", "rootfs"]);
  assert.deepEqual(second.artefacts, { rootfs: "admis", paquet: "admis" });
});

test("un artefact dont les octets ne sont pas ceux de l'épingle n'est PAS rangé", async () => {
  const magasin = magasinDEpreuve();
  const faux = {
    recuperer: async (url) => {
      const nom = NOM_A_L_ADRESSE.get(String(url));
      const octets = nom === "kernel" ? octetsDe(48, 9) : OCTETS[nom];
      return new Response(octets, { status: 200 });
    },
  };
  const bilan = await precharger({ magasin, recuperer: faux.recuperer });
  assert.equal(bilan.artefacts.kernel, "echec");
  assert.equal(await magasin.contient(pin("kernel")), false);
});

test("sans magasin, sans stockage ou sans place : AUCUNE demande au réseau", async () => {
  const sansMagasin = origine();
  assert.deepEqual(await precharger({ magasin: null, recuperer: sansMagasin.recuperer }), {
    issue: ISSUES.sansMagasin,
  });
  const panne = origine();
  const magasinEnPanne = {
    ...magasinDEpreuve(),
    contient: async () => {
      throw Object.assign(new Error("transitoire"), { name: "UnknownError" });
    },
  };
  assert.deepEqual(await precharger({ magasin: magasinEnPanne, recuperer: panne.recuperer }), {
    issue: ISSUES.stockageIndisponible,
  });
  const sansPlace = origine();
  const demandees = [];
  const bilan = await precharger({
    magasin: magasinDEpreuve(),
    recuperer: sansPlace.recuperer,
    peutAdmettre: async (octets) => {
      demandees.push(octets);
      return false;
    },
  });
  assert.deepEqual(bilan, { issue: ISSUES.placeInsuffisante });
  // La place est demandée pour TOUT, une fois, avant le premier octet.
  const total = Object.values(OCTETS).reduce((somme, octets) => somme + octets.byteLength, 0);
  assert.deepEqual(demandees, [total]);
  const mesureEnPanne = await precharger({
    magasin: magasinDEpreuve(),
    recuperer: sansPlace.recuperer,
    peutAdmettre: async () => {
      throw new Error("estimation indisponible");
    },
  });
  assert.deepEqual(mesureEnPanne, { issue: ISSUES.placeInsuffisante });
  assert.deepEqual([...sansMagasin.demandes, ...panne.demandes, ...sansPlace.demandes], []);
});

test("DEUX ONGLETS : le verrou tenu ailleurs fait renoncer le téléchargement anticipé, sans demande", async () => {
  const verrous = verrousDEpreuve();
  const ici = origine();
  let bilan;
  await verrous.request(NOM_DU_VERROU_DES_ARTEFACTS, {}, async () => {
    bilan = await precharger({ magasin: magasinDEpreuve(), recuperer: ici.recuperer, verrous });
  });
  assert.deepEqual(bilan, { issue: ISSUES.occupe });
  assert.deepEqual(ici.demandes, []);
});

test("le boot ATTEND un téléchargement anticipé en cours, le DIT, puis sert ce qu'il a rangé", async () => {
  const verrous = verrousDEpreuve();
  const magasin = magasinDEpreuve();
  let finirLAvance;
  const avance = new Promise((resoudre) => (finirLAvance = resoudre));
  const anticipe = siLeVerrouEstLibre(
    async () => {
      await avance;
      return precharger({ magasin, recuperer: origine().recuperer, verrous: null });
    },
    { verrous },
  );
  poserLaPhase(PHASES_DU_BOOT.preparation);
  const etapes = [];
  const boot = sousLeVerrouDesArtefacts(
    async () => {
      etapes.push("boot sous le verrou");
      return magasin.contient(pin("rootfs"));
    },
    { verrous, quandIlFautAttendre: () => etapes.push("attend") },
  );
  await new Promise((resoudre) => setTimeout(resoudre, 10));
  assert.deepEqual(etapes, ["attend"], "le boot n'a pas commencé sans le verrou");
  finirLAvance();
  assert.equal((await anticipe).issue, ISSUES.fait);
  assert.equal(await boot, true, "le boot trouve ce que le téléchargement anticipé a rangé");
  assert.deepEqual(etapes, ["attend", "boot sous le verrou"]);
  poserLaPhase(null);
});

test("le boot n'attend pas sans fin : passé l'attente maximale, il acquiert sans le verrou", async () => {
  const verrous = verrousDEpreuve();
  verrous.tenus.add(NOM_DU_VERROU_DES_ARTEFACTS);
  // Sous Node, la minuterie d'`AbortSignal.timeout` ne retient pas la boucle d'événements : sans
  // cette garde, Node 22 conclut l'épreuve avant l'échéance (CI de la PR #352).
  const garde = setTimeout(() => {}, 1_000);
  try {
    const rendu = await sousLeVerrouDesArtefacts(async () => "acquis sans verrou", {
      verrous,
      attenteMaxMs: 20,
    });
    assert.equal(rendu, "acquis sans verrou");
  } finally {
    clearTimeout(garde);
  }
});

test("une erreur du geste, sous le verrou, remonte telle quelle et n'est jamais rejouée", async () => {
  let essais = 0;
  const geste = async () => {
    essais += 1;
    throw Object.assign(new Error("coupé"), { name: "AbortError" });
  };
  const libre = verrousDEpreuve();
  await assert.rejects(sousLeVerrouDesArtefacts(geste, { verrous: libre }), /coupé/);
  assert.equal(essais, 1);
  const occupe = verrousDEpreuve();
  const tenu = occupe.request(
    NOM_DU_VERROU_DES_ARTEFACTS,
    {},
    () => new Promise((resoudre) => setTimeout(resoudre, 10)),
  );
  await assert.rejects(sousLeVerrouDesArtefacts(geste, { verrous: occupe }), /coupé/);
  await tenu;
  assert.equal(essais, 2, "accordé puis en échec : le geste n'est pas rejoué sans le verrou");
});

test("sans `navigator.locks`, les deux gestes s'exécutent sans verrou, comme avant", async () => {
  assert.equal(await sousLeVerrouDesArtefacts(async () => 1, { verrous: null }), 1);
  assert.equal(await siLeVerrouEstLibre(async () => 2, { verrous: null }), 2);
});

test("la PHASE dit le téléchargement seulement quand des octets viennent du réseau", async () => {
  const magasin = magasinDEpreuve();
  await precharger({ magasin, recuperer: origine().recuperer });
  poserLaPhase(PHASES_DU_BOOT.preparation);
  await acquerirALEtape4(magasin, origine());
  assert.equal(
    phaseDuBoot(),
    PHASES_DU_BOOT.preparation,
    "servi par le magasin : aucun téléchargement",
  );
  // Un seul artefact absent suffit à dire le téléchargement.
  const presqueComplet = magasinDEpreuve();
  await precharger({
    magasin: presqueComplet,
    recuperer: origine({ refuses: ["paquet"] }).recuperer,
  });
  poserLaPhase(PHASES_DU_BOOT.preparation);
  await acquerirALEtape4(presqueComplet, origine());
  assert.equal(phaseDuBoot(), PHASES_DU_BOOT.telechargement);
  const autre = magasinDEpreuve();
  await precharger({ magasin: autre, recuperer: origine({ refuses: ["kernel"] }).recuperer });
  poserLaPhase(PHASES_DU_BOOT.preparation);
  await acquerirALEtape4(autre, origine());
  assert.equal(phaseDuBoot(), PHASES_DU_BOOT.telechargement, "un petit artefact aussi");
  poserLaPhase(null);
});

test("le magasin CONTIENT un artefact complet à sa taille, et rien d'autre", async () => {
  const magasin = magasinDEpreuve();
  assert.equal(await magasin.contient(pin("bios")), false);
  await magasin.admettre({ sha256: pin("bios").sha256, octets: OCTETS.bios });
  assert.equal(await magasin.contient(pin("bios")), true);
  assert.equal(await magasin.contient({ ...pin("bios"), octets: 31 }), false, "autre taille");
  assert.equal(
    await magasin.contient({ sha256: "../bios", octets: 32 }),
    false,
    "pas une empreinte",
  );
});

function instantaneDEpreuve() {
  const bruts = { delta: octetsDe(1024, 8), etat: octetsDe(8192, 9) };
  const instantane = { prefixe: "/instantane/" };
  const fichiers = new Map();
  for (const [cle, brut] of Object.entries(bruts)) {
    const compresse = gzipSync(brut);
    instantane[cle] = {
      nom: `${cle}.gz`,
      octets: brut.byteLength,
      sha256: empreinteDe(brut),
      compression: "gzip",
      transfertOctets: compresse.byteLength,
    };
    fichiers.set(`/instantane/${cle}.gz`, compresse);
  }
  const coeur = origine();
  const demandes = [];
  const recuperer = async (url, options) => {
    demandes.push(url);
    return fichiers.has(url) ? new Response(fichiers.get(url)) : coeur.recuperer(url, options);
  };
  return { instantane, bruts, recuperer, demandes };
}

test("l'instantané comprimé est préchargé après le cœur et survit à la rétention du boot", async () => {
  const { instantane, bruts, recuperer } = instantaneDEpreuve();
  const magasin = magasinDEpreuve();
  magasin.retenir = ({ rootfs, paquet, autres }) => magasin.purger([rootfs, paquet, ...autres]);
  const bilan = await precharger({ magasin, recuperer, instantane });
  assert.deepEqual(Object.values(bilan.artefacts), Array(9).fill("admis"));
  const runtime = { ...runtimeDEpreuve(), instantane };
  const avant = globalThis.fetch;
  globalThis.fetch = () => assert.fail("le boot doit servir le magasin");
  try {
    await loadRuntime(runtime, { magasin });
    for (const cle of ["etat", "delta"]) {
      const acquis = await acquerirUnMorceau(instantane[cle], {
        prefixe: instantane.prefixe,
        magasin,
        recuperer: globalThis.fetch,
      });
      assert.deepEqual(acquis.octets, bruts[cle]);
      assert.equal(acquis.transfere, 0);
    }
  } finally {
    globalThis.fetch = avant;
  }
  assert.deepEqual(await precharger({ magasin, instantane, recuperer: () => assert.fail() }), {
    issue: ISSUES.dejaPresent,
  });
});

test("le budget du cœur passe en premier ; refuser l'instantané laisse les sept artefacts rangés", async () => {
  const { instantane, recuperer, demandes } = instantaneDEpreuve();
  const magasin = magasinDEpreuve();
  const budgets = [];
  const total = Object.values(OCTETS).reduce((somme, o) => somme + o.byteLength, 0);
  const bilan = await precharger({
    magasin,
    instantane,
    recuperer,
    peutAdmettre: async (octets) => {
      budgets.push(octets);
      if (budgets.length === 1) {
        assert.equal(demandes.length, 0);
        return true;
      }
      for (const nom of Object.keys(OCTETS)) assert.equal(await magasin.contient(pin(nom)), true);
      return false;
    },
  });
  assert.deepEqual(budgets, [total, instantane.etat.octets + instantane.delta.octets]);
  assert.equal(bilan.issue, ISSUES.fait);
  assert.deepEqual(Object.values(bilan.artefacts), Array(7).fill("admis"));
  assert.equal(demandes.length, 7);
});

test("cœur déjà présent : seuls les morceaux manquants de l'instantané comptent au budget", async () => {
  const { instantane, bruts, recuperer, demandes } = instantaneDEpreuve();
  const magasin = magasinDEpreuve();
  await precharger({ magasin, recuperer: origine().recuperer });
  await magasin.admettre({ sha256: instantane.delta.sha256, octets: bruts.delta });
  const budgets = [];
  const bilan = await precharger({
    magasin,
    instantane,
    recuperer,
    peutAdmettre: async (octets) => {
      budgets.push(octets);
      return true;
    },
  });
  assert.deepEqual(budgets, [instantane.etat.octets]);
  assert.deepEqual(demandes, ["/instantane/etat.gz"]);
  assert.deepEqual(bilan.artefacts, { "instantane.etat": "admis" });
});

test("un cœur non admis empêche toute tentative de précharger l'instantané", async () => {
  const { instantane, recuperer, demandes } = instantaneDEpreuve();
  const magasin = magasinDEpreuve({ peutAdmettre: async () => false });
  const budgets = [];
  await precharger({
    magasin,
    instantane,
    recuperer,
    peutAdmettre: async (octets) => {
      budgets.push(octets);
      return true;
    },
  });
  assert.equal(budgets.length, 1);
  assert.equal(demandes.length, 7);
});

test(
  "les cinq petits partent ensemble ; les gros attendent la fin de chaque admission",
  { timeout: 1000 },
  async () => {
    const { instantane, recuperer } = instantaneDEpreuve();
    const magasin = magasinDEpreuve();
    const petitsPartis = Promise.withResolvers();
    const libererPetits = Promise.withResolvers();
    const enCours = new Set();
    const ordre = [];
    const enVol = precharger({
      instantane,
      magasin: {
        ...magasin,
        admettre: async (artefact) => {
          await magasin.admettre(artefact);
          enCours.delete(artefact.sha256);
        },
      },
      recuperer: async (url, options) => {
        const nom = NOM_A_L_ADRESSE.get(url);
        const petit = ["wasm", "bios", "vgaBios", "kernel", "initrd"].includes(nom);
        const morceau = nom ? pin(nom) : instantane[url.includes("delta") ? "delta" : "etat"];
        if (!petit) assert.equal(enCours.size, 0, "aucun autre tampon avant ce gros artefact");
        enCours.add(morceau.sha256);
        ordre.push(nom ?? url);
        if (petit) {
          if (enCours.size === 5) petitsPartis.resolve();
          await libererPetits.promise;
        }
        return recuperer(url, options);
      },
    });
    await petitsPartis.promise;
    assert.equal(ordre.length, 5);
    libererPetits.resolve();
    await enVol;
    assert.deepEqual(ordre.slice(5), [
      "rootfs",
      "paquet",
      "/instantane/delta.gz",
      "/instantane/etat.gz",
    ]);
  },
);

test(
  "annuler les petits en vol ferme le lot sans admission ni gros téléchargement",
  { timeout: 1000 },
  async () => {
    const controleur = new AbortController();
    const partis = Promise.withResolvers();
    const signaux = [];
    const magasin = magasinDEpreuve();
    const verrous = verrousDEpreuve();
    const enVol = precharger({
      magasin: { ...magasin, admettre: () => assert.fail("aucune admission après annulation") },
      verrous,
      signal: controleur.signal,
      recuperer: (_url, { signal }) =>
        new Promise((_, rejeter) => {
          signaux.push(signal);
          signal.addEventListener("abort", () => rejeter(signal.reason), { once: true });
          if (signaux.length === 5) partis.resolve();
        }),
    });
    await partis.promise;
    controleur.abort();
    await assert.rejects(enVol, { name: "AbortError" });
    assert.equal(signaux.length, 5);
    assert.ok(signaux.every((signal) => signal.aborted));
    assert.equal(verrous.tenus.size, 0);
  },
);

for (const ecart of ["empreinte", "taille"]) {
  test(`instantané : ${ecart} invalide, aucun octet altéré admis`, async () => {
    const { instantane, recuperer } = instantaneDEpreuve();
    if (ecart === "empreinte") instantane.etat.sha256 = "f".repeat(64);
    else instantane.etat.octets += 1;
    const magasin = magasinDEpreuve();
    const bilan = await precharger({ instantane, recuperer, magasin });
    assert.equal(bilan.artefacts["instantane.etat"], "echec");
    assert.equal(await magasin.contient(instantane.etat), false);
    assert.equal(bilan.artefacts["instantane.delta"], "admis");
  });
}

/** OPFS minimal : les primitives réelles du magasin, avec une écriture contrôlée par l'épreuve. */
function stockageDEpreuve(primitives, avantEcriture) {
  const dossier = {
    async getFileHandle(nom, { create } = {}) {
      if (!primitives.fichiers.has(nom)) {
        if (!create) throw Object.assign(new Error("absent"), { name: "NotFoundError" });
        primitives.fichiers.set(nom, new Uint8Array());
      }
      return {
        getFile: async () => new Blob([primitives.fichiers.get(nom)]),
        move: (vers) => primitives.renommer(nom, vers),
        createWritable: async () => ({
          write: async ({ position, data }) => {
            await avantEcriture(nom);
            await primitives.ecrire(nom, position, data);
          },
          close: async () => {},
          abort: async () => {},
        }),
      };
    },
    removeEntry: (nom) => primitives.supprimer(nom),
    async *entries() {
      for (const nom of await primitives.lister()) yield [nom, { kind: "file" }];
    },
  };
  return {
    getDirectory: async () => ({ getDirectoryHandle: async () => dossier }),
    estimate: async () => ({ usage: 0, quota: 2 ** 32 }),
  };
}

test("une admission préchargée qui dépasse 20 s réussit avant 60 s ; le boot garde 20 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const primitives = primitivesEnMemoire();
  for (const nom of Object.keys(OCTETS).filter((nom) => nom !== "rootfs")) {
    primitives.fichiers.set(pin(nom).sha256, OCTETS[nom]);
  }
  const ecriture = Promise.withResolvers();
  const liberer = Promise.withResolvers();
  const stockage = stockageDEpreuve(primitives, async (nom) => {
    if (nom === `${pin("rootfs").sha256}.partiel`) {
      ecriture.resolve();
      await liberer.promise;
    }
  });
  const precedent = Object.getOwnPropertyDescriptor(globalThis.navigator, "storage");
  Object.defineProperty(globalThis.navigator, "storage", { configurable: true, value: stockage });
  t.after(() => {
    if (precedent) Object.defineProperty(globalThis.navigator, "storage", precedent);
    else delete globalThis.navigator.storage;
  });
  const enCours = prechargerLeRuntime(runtimeDEpreuve(), { recuperer: origine().recuperer });
  await ecriture.promise;
  t.mock.timers.tick(30_000);
  liberer.resolve();
  const bilan = await enCours;
  assert.equal(bilan.artefacts.rootfs, "admis");
  assert.equal(await primitives.taille(pin("rootfs").sha256), OCTETS.rootfs.byteLength);

  const jamais = Promise.withResolvers();
  stockage.getDirectory = () => jamais.promise;
  const lent = ouvrirLeMagasinOpfs({ stockage });
  const refus = assert.rejects(
    lent.admettre({ sha256: pin("rootfs").sha256, octets: OCTETS.rootfs }),
    {
      code: "MAGASIN_LENT",
    },
  );
  t.mock.timers.tick(20_000);
  await refus;
});

test(
  "une réponse réseau tardive après annulation n'est jamais admise",
  { timeout: 1000 },
  async () => {
    const controleur = new AbortController();
    const partis = Promise.withResolvers();
    const liberer = Promise.withResolvers();
    let demandes = 0;
    const magasin = magasinDEpreuve();
    const reseau = origine();
    const enCours = precharger({
      signal: controleur.signal,
      magasin: { ...magasin, admettre: () => assert.fail("réponse abandonnée") },
      recuperer: async (url) => {
        demandes += 1;
        if (demandes === 5) partis.resolve();
        await liberer.promise;
        return reseau.recuperer(url);
      },
    });
    await partis.promise;
    controleur.abort();
    liberer.resolve();
    await assert.rejects(enCours, { name: "AbortError" });
    assert.equal(demandes, 5);
  },
);

test("un budget cœur refusé arrête tout même si le budget suivant aurait accepté l'instantané", async () => {
  const { instantane, recuperer, demandes } = instantaneDEpreuve();
  let appels = 0;
  const bilan = await precharger({
    magasin: magasinDEpreuve(),
    instantane,
    recuperer,
    peutAdmettre: async () => ++appels > 1,
  });
  assert.equal(bilan.issue, ISSUES.placeInsuffisante);
  assert.equal(appels, 1, "aucun budget d'instantané après le refus du cœur");
  assert.deepEqual(demandes, [], "aucun téléchargement, y compris vers l'instantané");
});
