import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  creerMagasinDArtefacts,
  TRANCHE_OCTETS,
  tranchesEtRacineSync,
} from "../../src/vm/magasin-d-artefacts.mjs";
import { acquerirLeDisqueSysteme } from "../../src/vm/acquisition-du-disque-systeme.mjs";
import { primitivesEnMemoire } from "./magasin-en-memoire.mjs";

const sha = (v) => createHash("sha256").update(v).digest("hex");
// Une garde retirée doit produire une assertion, sans attendre le délai global de node:test.
async function avecChienDeGarde(operation) {
  let minuterie;
  try {
    return await Promise.race([
      operation,
      new Promise((_, rejeter) => {
        minuterie = setTimeout(() => rejeter(new Error("chien de garde de l'épreuve")), 500);
      }),
    ]);
  } finally {
    clearTimeout(minuterie);
  }
}

async function reserve() {
  const octets = new Uint8Array(TRANCHE_OCTETS * 2 + 512).fill(37);
  const morceau = {
    octets: octets.length,
    sha256: sha(octets),
    racine: tranchesEtRacineSync(octets, sha).racine,
  };
  const primitives = primitivesEnMemoire();
  const magasin = creerMagasinDArtefacts({ primitives });
  await magasin.admettre({ ...morceau, octets });
  return { octets, morceau, primitives, magasin };
}

test("la lecture différée n'ouvre que la liste, puis deux tranches pour 4 Kio à cheval", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  const ecritures = primitives.ecritures.length;
  assert.deepEqual(primitives.lectures, []);
  const sortie = await lecture.lire(TRANCHE_OCTETS - 2048, 4096);
  assert.deepEqual(sortie, new Uint8Array(4096).fill(37));
  assert.deepEqual(primitives.lectures, [TRANCHE_OCTETS, TRANCHE_OCTETS]);
  assert.equal(lecture.cacheOctets(), 2 * TRANCHE_OCTETS);
  sortie.fill(0);
  assert.equal((await lecture.lire(0, 1))[0], 37);
  assert.equal(primitives.lectures.length, 2, "la première tranche vérifiée est encore en cache");
  await lecture.lire(2 * TRANCHE_OCTETS, 512);
  await lecture.lire(TRANCHE_OCTETS, 1);
  assert.deepEqual(primitives.lectures, [TRANCHE_OCTETS, TRANCHE_OCTETS, 512, TRANCHE_OCTETS]);
  assert.equal(lecture.cacheOctets(), 2 * TRANCHE_OCTETS);
  assert.equal(primitives.ecritures.length, ecritures, "aucune écriture OPFS au service");
  const { lectureOpfsMs, verificationSha256Ms, ...compteurs } = lecture.profil();
  assert.ok(lectureOpfsMs >= 0 && verificationSha256Ms >= 0);
  assert.deepEqual(compteurs, {
    accesTranches: 5,
    lecturesOpfs: 4,
    octetsOpfs: 3 * TRANCHE_OCTETS + 512,
    verificationsSha256: 4,
    relectures: 1,
  });
});

test("une seconde tranche altérée refuse toute la plage et condamne le lecteur", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  primitives.fichiers.get(morceau.sha256)[TRANCHE_OCTETS] ^= 1;
  await assert.rejects(lecture.lire(TRANCHE_OCTETS - 2048, 4096), /tranche.*intégrité/);
  await assert.rejects(lecture.lire(0, 1), /tranche.*intégrité/);
});

test("la tranche la moins récente est évincée, même si elle est courte, et revérifiée", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  const fin = 2 * TRANCHE_OCTETS;
  await lecture.lire(fin, 512);
  await lecture.lire(0, 1);
  await lecture.lire(TRANCHE_OCTETS, 1);
  assert.equal(lecture.cacheOctets(), 2 * TRANCHE_OCTETS);
  primitives.fichiers.get(morceau.sha256)[fin] ^= 1;
  await assert.rejects(lecture.lire(fin, 512), /intégrité/);
});

test("lecture courte, suppression et erreur OPFS échouent sans livrer d'octets", async () => {
  for (const cas of ["courte", "absente", "erreur"]) {
    const { morceau, primitives, magasin } = await reserve();
    const lecture = await magasin.ouvrirLecture(morceau);
    if (cas === "courte") primitives.fichiers.set(morceau.sha256, new Uint8Array(32));
    if (cas === "absente") primitives.fichiers.delete(morceau.sha256);
    if (cas === "erreur")
      primitives.lire = async () => {
        throw new Error("OPFS indisponible");
      };
    await assert.rejects(lecture.lire(0, 1));
  }
});

test("la racine épinglée, la liste et la taille conditionnent l'ouverture", async () => {
  const { morceau, primitives, magasin } = await reserve();
  assert.equal(await magasin.ouvrirLecture({ ...morceau, racine: "0".repeat(64) }), null);
  assert.equal(await magasin.ouvrirLecture({ ...morceau, racine: undefined }), null);
  assert.equal(await magasin.ouvrirLecture({ ...morceau, sha256: "../autre" }), null);
  assert.equal(await magasin.ouvrirLecture({ ...morceau, octets: morceau.octets + 1 }), null);
  primitives.fichiers.delete(`${morceau.sha256}.tranches`);
  assert.equal(await magasin.ouvrirLecture(morceau), null);
});

test("plages invalides refusées avant allocation ou lecture", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  for (const [debut, taille] of [
    [-1, 1],
    [0, -1],
    [0.5, 1],
    [0, NaN],
    [morceau.octets, 1],
    [0, TRANCHE_OCTETS + 1],
  ]) {
    await assert.rejects(lecture.lire(debut, taille), /plage/);
  }
  assert.deepEqual(await lecture.lire(morceau.octets, 0), new Uint8Array());
  assert.deepEqual(primitives.lectures, []);
});

test("les lectures concurrentes réutilisent une tranche vérifiée et n'exposent jamais le cache", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  const sorties = await Promise.all([
    lecture.lire(0, 4),
    lecture.lire(4, 4),
    lecture.lire(TRANCHE_OCTETS, 4),
  ]);
  assert.deepEqual(
    sorties.map((v) => [...v]),
    Array.from({ length: 3 }, () => [37, 37, 37, 37]),
  );
  sorties[0].fill(0);
  assert.deepEqual(await lecture.lire(0, 4), Uint8Array.of(37, 37, 37, 37));
  assert.deepEqual(primitives.lectures, [TRANCHE_OCTETS, TRANCHE_OCTETS]);
});

test("l'acquisition conserve seulement le préfixe HDA en RAM si le paquet est vérifiable à la demande", async () => {
  const { morceau: paquet, primitives, magasin } = await reserve();
  const contenu = new Uint8Array(512).fill(2);
  const rootfs = { url: "/rootfs", octets: contenu.length, sha256: sha(contenu) };
  const disque = await acquerirLeDisqueSysteme({
    rootfs,
    paquet,
    magasin,
    recuperer: async () => new Response(contenu),
  });
  assert.equal(disque.tampon.length, disque.plan.paquet.debut);
  assert.equal(disque.vues.paquet.byteLength, paquet.octets);
  assert.equal(typeof disque.vues.paquet.lire, "function");
  assert.equal(disque.mesures.disqueOctets, disque.plan.octets);
  assert.deepEqual(primitives.lectures, [], "aucun octet du paquet n'est relu à l'acquisition");
});

test("une lecture OPFS suspendue expire et condamne le lecteur sans remise tardive", async () => {
  const { morceau, primitives, magasin } = await reserve();
  // L'ouverture garde son délai normal ; seule la lecture suspendue reçoit 10 ms.
  let delai = 20_000;
  const lecture = await magasin.ouvrirLecture(morceau, { delaiMs: { valueOf: () => delai } });
  delai = 10;
  const lire = primitives.lire;
  let terminer;
  primitives.lire = (...args) =>
    new Promise((suite) => {
      terminer = () => suite(lire(...args));
    });
  await assert.rejects(avecChienDeGarde(lecture.lire(0, 1)), /délai/);
  terminer();
  await assert.rejects(avecChienDeGarde(lecture.lire(0, 1)), /délai/);
});

test("l'ouverture OPFS suspendue expire sans lancer une lecture du paquet", async () => {
  const { morceau, primitives, magasin } = await reserve();
  primitives.taille = () => new Promise(() => {});
  await assert.rejects(avecChienDeGarde(magasin.ouvrirLecture(morceau, { delaiMs: 10 })), /délai/);
  assert.deepEqual(primitives.lectures, []);
});

test("première admission puis lecture différée ; refus d'admission garde un repli RAM vérifié", async () => {
  for (const admis of [true, false]) {
    const contenu = new Uint8Array(512).fill(7);
    const morceau = {
      url: "/image",
      octets: contenu.length,
      sha256: sha(contenu),
      racine: tranchesEtRacineSync(contenu, sha).racine,
    };
    const magasin = creerMagasinDArtefacts({
      primitives: primitivesEnMemoire(),
      peutAdmettre: async () => admis,
    });
    const disque = await acquerirLeDisqueSysteme({
      rootfs: morceau,
      paquet: morceau,
      magasin,
      recuperer: async () => new Response(contenu),
    });
    assert.equal(disque.mesures.paquetDiffere, admis);
    assert.equal(disque.tampon.length, admis ? disque.plan.paquet.debut : disque.plan.octets);
    if (!admis) assert.deepEqual(disque.vues.paquet, contenu);
  }
});

test("l'identité d'image reste identique entre RAM et lecteur authentifié, sans lire le paquet", async () => {
  const { empreinteDeLImage } = await import("../../src/vm/instantane-du-boot.mjs");
  const { morceau, magasin, primitives, octets } = await reserve();
  const artifacts = Object.fromEntries(
    ["wasm", "bios", "vgaBios", "kernel", "initrd", "rootfs", "paquet"].map((nom) => [
      nom,
      new Uint8Array(1),
    ]),
  );
  artifacts.paquet = octets;
  const avant = await empreinteDeLImage(artifacts);
  artifacts.paquet = await magasin.ouvrirLecture(morceau);
  assert.deepEqual(await empreinteDeLImage(artifacts, { paquet: morceau.sha256 }), avant);
  assert.deepEqual(primitives.lectures, []);
  await assert.rejects(empreinteDeLImage(artifacts), /paquet/);
  artifacts.paquet = { sha256: morceau.sha256 };
  await assert.rejects(empreinteDeLImage(artifacts, { paquet: morceau.sha256 }), /paquet/);
});

test("une lecture déclarée courte est refusée même si le tampon contient les bons octets", async () => {
  const { morceau, primitives, magasin } = await reserve();
  const lecture = await magasin.ouvrirLecture(morceau);
  const lire = primitives.lire;
  primitives.lire = async (...args) => (await lire(...args)) - 1;
  await assert.rejects(lecture.lire(0, 1), /intégrité/);
});

test("un magasin indisponible à l'ouverture et au service replie sur les octets réseau vérifiés", async () => {
  const contenu = new Uint8Array(512).fill(3);
  const morceau = {
    url: "/image",
    octets: contenu.length,
    sha256: sha(contenu),
    racine: tranchesEtRacineSync(contenu, sha).racine,
  };
  const indisponible = async () => {
    throw new Error("OPFS indisponible");
  };
  const magasin = { ouvrirLecture: indisponible, servir: indisponible, admettre: indisponible };
  const disque = await acquerirLeDisqueSysteme({
    rootfs: morceau,
    paquet: morceau,
    magasin,
    recuperer: async () => new Response(contenu),
  });
  assert.equal(disque.mesures.paquetDiffere, false);
  assert.deepEqual(disque.vues.paquet, contenu);
});

test("l'échéance tranche une E/S qui ne répond jamais, avant le chien de garde du test", async () => {
  const { morceau, primitives, magasin } = await reserve();
  // L'ouverture garde son délai normal ; seule la lecture suspendue reçoit 10 ms.
  let delai = 20_000;
  const lecture = await magasin.ouvrirLecture(morceau, { delaiMs: { valueOf: () => delai } });
  delai = 10;
  primitives.lire = () => new Promise(() => {});
  let minuterie;
  try {
    const resultat = await Promise.race([
      lecture.lire(0, 1).then(
        () => "servi",
        (e) => e.message,
      ),
      new Promise((suite) => {
        minuterie = setTimeout(() => suite("trop tard"), 500);
      }),
    ]);
    assert.match(resultat, /hors délai/);
  } finally {
    clearTimeout(minuterie);
  }
});
