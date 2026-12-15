import assert from "node:assert/strict";
import test from "node:test";

import { exporterVolumeV5, restaurerVolumeV5 } from "../../src/vm/archive-volume-v5.mjs";
import { CLE_DE_TEST } from "../../src/vm/cle-de-volume.mjs";
import { DOMAINES, importerMateriauMaitre } from "../../src/vm/derivation/cle-de-domaine.mjs";
import {
  ScellementV5,
  carteOctets,
  entier,
  exigerCarte,
} from "../../src/vm/generation-v5-format.mjs";
import { PAGE_HOTE_OCTETS } from "../../src/vm/generation-format.mjs";
import { etatPresentDuVolume } from "../../src/vm/instantane-du-boot.mjs";
import { ENTREE_V5_OCTETS } from "../../src/vm/journal-v5.mjs";
import { migrerVolumeV4VersV5 } from "../../src/vm/migration-v5.mjs";
import { openOpfsVolume } from "../../src/vm/opfs-volume-ouverture.mjs";
import { STORAGE_ERROR_CODES as CODES } from "../../src/vm/storage-errors.mjs";
import { createSyncAccessStore } from "../../src/vm/sync-access-double.mjs";
import {
  dispositionDuVolume,
  offsetDeSceau,
  SCEAU_OCTETS,
} from "../../src/vm/volume-chiffre-format.mjs";

const TAILLE = 17 * 512;
const NOM = "volume";
const FICHIERS = [NOM, `${NOM}.gen`, `${NOM}.temoin`];
const BLANC = new Uint8Array(512);
const ANCIEN = new Uint8Array(512).fill(52);
const NOUVEAU = new Uint8Array(512).fill(165);
const OPTIONS = { name: NOM, size: TAILLE, cle: CLE_DE_TEST, formatVersion: 5 };
const LIRE = { name: NOM, cle: CLE_DE_TEST, formatVersion: 5 };
const CARTE_DANS_RACINE = 32 + 12 + 120;

async function remplacer(support, nom, octets) {
  const handle = await support.openHandle(nom);
  try {
    handle.truncate(0);
    handle.write(octets);
    handle.flush();
  } finally {
    handle.close();
  }
}

async function copierEtats(etats) {
  const copie = createSyncAccessStore();
  for (const nom of FICHIERS) await remplacer(copie, nom, etats[nom]);
  return copie;
}

async function preparer(support = createSyncAccessStore()) {
  const volume = await openOpfsVolume({ ...OPTIONS, openHandle: support.openHandle });
  const naissance = Object.fromEntries(FICHIERS.map((nom) => [nom, support.snapshot(nom)]));
  await volume.write(0, ANCIEN);
  await volume.flush();
  await volume.close();
  return { support, naissance };
}

test("un blanc authentifié ne lit ni sceau ni chiffré, puis une écriture partielle le matérialise", async () => {
  const support = createSyncAccessStore();
  const backend = await openOpfsVolume({ ...OPTIONS, openHandle: support.openHandle });
  try {
    assert.equal(backend.scellementsCumules.volume, 0);
    assert.equal(carteOctets(512 * 1024 * 1024), 128 * 1024);
    const lectures = support.readCount(NOM);
    assert.deepEqual(await backend.read(TAILLE - 512, 512), BLANC);
    assert.equal(support.readCount(NOM), lectures);
    const octets = Uint8Array.of(10, 11, 12);
    const ecriture = backend.write(511, octets);
    octets.fill(0);
    await ecriture;
    assert.deepEqual(await backend.read(510, 5), Uint8Array.of(0, 10, 11, 12, 0));
    await backend.flush();
  } finally {
    await backend.close();
  }
  const relu = await openOpfsVolume({ ...LIRE, openHandle: support.openHandle });
  try {
    assert.deepEqual(await relu.read(510, 5), Uint8Array.of(0, 10, 11, 12, 0));
    assert.deepEqual(await relu.read(1024, 512), BLANC);
  } finally {
    await relu.close();
  }
});

test("une carte authentique est liée à la séquence, la géométrie, l'identité et au domaine", async () => {
  const materiau = await importerMateriauMaitre(CLE_DE_TEST);
  const volume = "0123456789abcdef0123456789abcdef";
  const chiffre = new ScellementV5({ materiau, volume, taille: TAILLE });
  const clair = Uint8Array.of(1, 0);
  const scelle = await chiffre.sceller(DOMAINES.racineCreuse, 9, clair);
  const nouvelleTentative = await chiffre.sceller(DOMAINES.racineCreuse, 9, clair);
  assert.notDeepEqual(scelle.subarray(0, 32), nouvelleTentative.subarray(0, 32));
  assert.deepEqual(await chiffre.ouvrir(DOMAINES.racineCreuse, 9, scelle, clair.length), clair);
  for (const [objet, domaine, sequence] of [
    [chiffre, DOMAINES.racineCreuse, 10],
    [chiffre, DOMAINES.temoinCreux, 9],
    [new ScellementV5({ materiau, volume, taille: TAILLE + 512 }), DOMAINES.racineCreuse, 9],
    [
      new ScellementV5({ materiau, volume: "1".repeat(32), taille: TAILLE }),
      DOMAINES.racineCreuse,
      9,
    ],
  ]) {
    await assert.rejects(() => objet.ouvrir(domaine, sequence, scelle, clair.length), {
      code: CODES.sceauRefuse,
    });
  }
});

test("l'ouvreur historique refuse de recréer les données v5 sous leur témoin", async () => {
  const { support } = await preparer();
  const temoin = support.snapshot(`${NOM}.temoin`);
  support.resize(NOM, 0);
  await assert.rejects(
    () => openOpfsVolume({ ...OPTIONS, formatVersion: undefined, openHandle: support.openHandle }),
    { code: CODES.generationCorrupt },
  );
  assert.equal(support.sizeOf(NOM), 0);
  assert.deepEqual(support.snapshot(`${NOM}.temoin`), temoin);
});

test("rejouer la carte et son témoin ne suffit pas tant que le sceau matérialisé subsiste", async () => {
  const { support, naissance } = await preparer();
  await remplacer(support, `${NOM}.gen`, naissance[`${NOM}.gen`]);
  await remplacer(support, `${NOM}.temoin`, naissance[`${NOM}.temoin`]);
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: support.openHandle }), {
    code: CODES.generationCorrupt,
    context: { volume: NOM, raison: "Un sceau existe pour un blanc hors journal." },
  });
});

test("troncature des données et de la carte, suppression d'un sceau ou de son chiffré", async () => {
  const disposition = dispositionDuVolume(TAILLE);
  const cas = [
    [
      "données coupées",
      NOM,
      (octets) => octets.subarray(0, octets.length - 1),
      CODES.geometryMismatch,
    ],
    ["données vidées", NOM, () => new Uint8Array(), CODES.generationCorrupt],
    ["carte coupée", `${NOM}.gen`, (octets) => octets.subarray(0, -1), CODES.generationCorrupt],
    [
      "sceau effacé",
      NOM,
      (octets) => {
        octets.fill(0, disposition.regionOffset, disposition.regionOffset + SCEAU_OCTETS);
        return octets;
      },
      CODES.generationCorrupt,
    ],
    [
      "chiffré effacé",
      NOM,
      (octets) => {
        octets.fill(0, disposition.chargeOffset, disposition.chargeOffset + 512);
        return octets;
      },
      CODES.sceauRefuse,
    ],
  ];
  for (const [casNom, fichier, alterer, code] of cas) {
    const { support } = await preparer();
    await remplacer(support, fichier, alterer(support.snapshot(fichier)));
    const lecturesJournal = support.readCount(`${NOM}.gen`);
    const ouvrir = () => openOpfsVolume({ ...OPTIONS, openHandle: support.openHandle });
    if (casNom === "chiffré effacé") {
      await assert.rejects(
        async () => {
          const backend = await ouvrir();
          try {
            await backend.read(0, 512);
          } finally {
            await backend.close();
          }
        },
        { code },
        casNom,
      );
    } else {
      await assert.rejects(ouvrir, { code }, casNom);
    }
    if (casNom === "carte coupée") assert.equal(support.readCount(`${NOM}.gen`), lecturesJournal);
    assert.ok(FICHIERS.every((nom) => !support.isOpen(nom)));
  }
});

test("une bascule de bit, un rejeu du couple carte/racine et une racine d'une branche au même rang sont refusés", async () => {
  const { support, naissance } = await preparer();
  const journal = `${NOM}.gen`;
  const temoin = `${NOM}.temoin`;
  const recent = support.snapshot(journal);
  const sali = recent.slice();
  sali[CARTE_DANS_RACINE] ^= 1;
  await remplacer(support, journal, sali);
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: support.openHandle }), {
    code: CODES.generationCorrupt,
  });
  await remplacer(support, journal, naissance[journal]);
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: support.openHandle }), {
    code: CODES.generationCorrupt,
  });

  const autre = await copierEtats(naissance);
  const autreBackend = await openOpfsVolume({ ...LIRE, openHandle: autre.openHandle });
  await autreBackend.write(1024, NOUVEAU);
  await autreBackend.flush();
  const journalAutre = autre.snapshot(journal);
  await autreBackend.close();
  // Le témoin reste celui de la branche courante qui pointe le même numéro de séquence.
  await remplacer(support, temoin, autre.snapshot(temoin));
  await remplacer(support, journal, recent);
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: support.openHandle }), {
    code: CODES.generationCorrupt,
  });
  assert.equal(journalAutre.length, 2 * PAGE_HOTE_OCTETS + ENTREE_V5_OCTETS);
});

test("coupures aux barrières du journal, de la racine, du témoin et du point de contrôle", async () => {
  const { support } = await preparer();
  const durable = Object.fromEntries(FICHIERS.map((nom) => [nom, support.snapshot(nom)]));
  const etats = [];
  const coups = [];
  let arme = false;
  const openHandle = async (nom) => {
    const handle = await support.openHandle(nom);
    return {
      ...handle,
      write(octets, { at }) {
        const ecrits = handle.write(octets, { at });
        if (arme) {
          coups.push(`write ${nom}`);
          if (nom === NOM) etats.push({ ...durable, [nom]: support.snapshot(nom) });
        }
        return ecrits;
      },
      flush() {
        handle.flush();
        if (arme) {
          coups.push(`flush ${nom}`);
          durable[nom] = support.snapshot(nom);
          etats.push({ ...durable });
        }
      },
      truncate(taille) {
        handle.truncate(taille);
        if (arme) coups.push(`truncate ${nom}`);
      },
    };
  };
  const backend = await openOpfsVolume({ ...LIRE, openHandle });
  arme = true;
  await backend.write(0, NOUVEAU);
  await backend.write(512, NOUVEAU);
  await backend.flush();
  await backend.generation.pointDeControle();
  await backend.close();
  assert.deepEqual(coups, [
    "write volume.gen",
    "write volume.gen",
    "flush volume.gen",
    "write volume.gen",
    "flush volume.gen",
    "write volume.temoin",
    "flush volume.temoin",
    "write volume",
    "write volume",
    "write volume",
    "write volume",
    "flush volume",
    "write volume.gen",
    "flush volume.gen",
    "write volume.temoin",
    "flush volume.temoin",
    "truncate volume.gen",
  ]);
  assert.equal(etats.length, 10);
  for (const [index, etat] of etats.entries()) {
    const copie = await copierEtats(etat);
    const backend = await openOpfsVolume({ ...LIRE, openHandle: copie.openHandle });
    try {
      assert.deepEqual(await backend.read(0, 512), index === 0 ? ANCIEN : NOUVEAU, `état ${index}`);
      assert.deepEqual(
        await backend.read(512, 512),
        index === 0 ? BLANC : NOUVEAU,
        `état ${index}`,
      );
    } finally {
      await backend.close();
    }
  }

  // Secteur de racine à moitié posé, et témoin à moitié posé, chacun à sa propre frontière.
  const racineDechiree = etats[0]["volume.gen"].slice();
  racineDechiree.set(
    etats[1]["volume.gen"].subarray(PAGE_HOTE_OCTETS, PAGE_HOTE_OCTETS + 70),
    PAGE_HOTE_OCTETS,
  );
  const interruption = await copierEtats({ ...etats[0], "volume.gen": racineDechiree });
  const ancien = await openOpfsVolume({ ...LIRE, openHandle: interruption.openHandle });
  assert.deepEqual(await ancien.read(512, 512), BLANC);
  await ancien.close();
  const temoinDechire = etats[1]["volume.temoin"].slice(0, 50);
  const refus = await copierEtats({ ...etats[1], "volume.temoin": temoinDechire });
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: refus.openHandle }), {
    code: CODES.generationCorrupt,
  });

  for (const position of [2 * PAGE_HOTE_OCTETS + 8, 2 * PAGE_HOTE_OCTETS + ENTREE_V5_OCTETS - 1]) {
    const chargeAlteree = etats[2]["volume.gen"].slice();
    chargeAlteree[position] ^= 1;
    const copie = await copierEtats({ ...etats[2], "volume.gen": chargeAlteree });
    await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: copie.openHandle }), {
      code: CODES.generationCorrupt,
    });
  }
  const chargeTronquee = etats[2]["volume.gen"].slice(0, -1);
  const copie = await copierEtats({ ...etats[2], "volume.gen": chargeTronquee });
  await assert.rejects(() => openOpfsVolume({ ...LIRE, openHandle: copie.openHandle }), {
    code: CODES.generationCorrupt,
  });
});

test("une seconde reprise retrouve les secteurs si le témoin du point de contrôle échoue", async () => {
  const { support } = await preparer();
  const temoin = `${NOM}.temoin`;
  let sequenceInterrompue;
  const openHandle = async (nom) => {
    const handle = await support.openHandle(nom);
    if (nom !== temoin) return handle;
    return {
      ...handle,
      write(octets, options) {
        if (entier(octets, 8) === sequenceInterrompue) {
          throw new DOMException("Coupure avant l'écriture du témoin", "QuotaExceededError");
        }
        return handle.write(octets, options);
      },
    };
  };
  const ouvrir = () => openOpfsVolume({ ...LIRE, openHandle });
  const backend = await ouvrir();
  const sequence = backend.generation.sequenceValidee;
  try {
    await backend.write(0, NOUVEAU);
    await backend.write(512, ANCIEN);
    sequenceInterrompue = sequence + 1;
    await assert.rejects(() => backend.flush(), { code: CODES.quotaExceeded });
  } finally {
    await backend.close();
  }
  assert.equal(entier(support.snapshot(temoin), 8), sequence);

  sequenceInterrompue = sequence + 2;
  await assert.rejects(ouvrir, { code: CODES.quotaExceeded });

  const repris = await openOpfsVolume({ ...LIRE, openHandle: support.openHandle });
  try {
    assert.deepEqual(await repris.read(0, 512), NOUVEAU);
    assert.deepEqual(await repris.read(512, 512), ANCIEN);
  } finally {
    await repris.close();
  }
});

test("l'archive compacte restaure ses secteurs sous une nouvelle identité", async (t) => {
  const { support } = await preparer();
  const morceaux = [];
  const rapport = await exporterVolumeV5({
    name: NOM,
    cle: CLE_DE_TEST,
    openHandle: support.openHandle,
    write: (octets) => morceaux.push(octets),
  });
  const archive = Buffer.concat(morceaux);
  assert.equal(rapport.secteurs, 1);
  assert.equal(archive.length, 40 + 60 + 32 + carteOctets(TAILLE) + 34 + 512);
  const cible = createSyncAccessStore();
  const restaurer = (octets, name) =>
    restaurerVolumeV5({
      name,
      byteLength: octets.length,
      read: (offset, taille) => Uint8Array.from(octets.subarray(offset, offset + taille)),
      cle: CLE_DE_TEST,
      openHandle: cible.openHandle,
    });
  const restauree = await restaurer(archive, NOM);
  const backend = await openOpfsVolume({ ...LIRE, openHandle: cible.openHandle });
  try {
    assert.notEqual(restauree.volume, rapport.volume);
    assert.deepEqual(await backend.read(0, 512), ANCIEN);
    assert.deepEqual(await backend.read(512, 512), BLANC);
  } finally {
    await backend.close();
  }

  const tronquee = archive.subarray(0, -1);
  await assert.rejects(() => restaurer(tronquee, "tronquee"), { code: CODES.engagementInvalide });
  const tropLongue = Buffer.concat([archive, Uint8Array.of(0)]);
  await assert.rejects(() => restaurer(tropLongue, "trop-longue"), {
    code: CODES.engagementInvalide,
    context: { volume: "archive", raison: "Longueur incompatible avec la carte." },
  });
  const corrompue = Buffer.from(archive);
  corrompue[corrompue.length - 1] ^= 1;
  await assert.rejects(() => restaurer(corrompue, "corrompue"), { code: CODES.sceauRefuse });
  await assert.rejects(
    () => openOpfsVolume({ ...LIRE, name: "corrompue", openHandle: cible.openHandle }),
    { code: CODES.volumeIncomplet },
  );
  await assert.rejects(() => restaurer(archive, NOM), { code: CODES.busy });

  await t.test(
    "mélanger deux exports authentiques de générations distinctes est refusé par l'engagement",
    async () => {
      const a1 = archive;
      const ecrireV2 = await openOpfsVolume({ ...LIRE, openHandle: support.openHandle });
      try {
        await ecrireV2.write(0, NOUVEAU);
        await ecrireV2.flush();
      } finally {
        await ecrireV2.close();
      }
      const morceauxV2 = [];
      await exporterVolumeV5({
        name: NOM,
        cle: CLE_DE_TEST,
        openHandle: support.openHandle,
        write: (octets) => morceauxV2.push(octets),
      });
      const a2 = Buffer.concat(morceauxV2);
      const debut = 40 + 32 + carteOctets(TAILLE) + 60;
      const melange = Buffer.concat([a2.subarray(0, debut), a1.subarray(debut)]);
      await assert.rejects(() => restaurer(melange, "melange"), {
        code: CODES.engagementInvalide,
        context: {
          volume: "archive",
          raison: "Les sceaux ne correspondent pas à la carte engagée.",
        },
      });
    },
  );

  await t.test(
    "des secteurs authentiques sont refusés si l'empreinte de région diverge",
    async (t) => {
      const ouvrir = ScellementV5.prototype.ouvrir;
      t.mock.method(ScellementV5.prototype, "ouvrir", async function (domaine, ...parametres) {
        const clair = await ouvrir.call(this, domaine, ...parametres);
        // Injecter la divergence après authentification, en conservant la carte et les secteurs.
        if (domaine === DOMAINES.archive) clair[0] ^= 1;
        return clair;
      });
      await assert.rejects(() => restaurer(archive, "empreinte-divergente"), {
        code: CODES.engagementInvalide,
        context: {
          volume: "archive",
          raison: "Les sceaux ne correspondent pas à la carte engagée.",
        },
      });
      await assert.rejects(
        () =>
          openOpfsVolume({ ...LIRE, name: "empreinte-divergente", openHandle: cible.openHandle }),
        { code: CODES.volumeIncomplet },
      );
    },
  );
});

test("le volume v4 est vérifié jusqu'au dernier secteur et conservé pendant sa migration", async () => {
  const support = createSyncAccessStore();
  const backend = await openOpfsVolume({
    ...OPTIONS,
    formatVersion: 4,
    openHandle: support.openHandle,
  });
  await backend.write(0, ANCIEN);
  await backend.write(TAILLE - 512, NOUVEAU);
  await backend.flush();
  await backend.close();

  const original = support.snapshot(NOM);
  const corrompu = original.slice();
  // Dernier chiffré seulement. La vérification de région v4 ne suffit donc pas.
  corrompu[corrompu.length - 1] ^= 1;
  await remplacer(support, NOM, corrompu);
  const migrer = (cible) =>
    migrerVolumeV4VersV5({ name: NOM, cible, cle: CLE_DE_TEST, openHandle: support.openHandle });
  await assert.rejects(() => migrer("incomplete"), { code: CODES.sceauRefuse });
  assert.equal(support.sizeOf("incomplete"), 0);
  await remplacer(support, NOM, original);

  const ouvrirAvecCoupure = async (nom) => {
    const handle = await support.openHandle(nom);
    if (nom !== "incomplete.gen") return handle;
    return {
      ...handle,
      write(octets, { at }) {
        if (at >= 2 * PAGE_HOTE_OCTETS) throw new DOMException("Coupure", "QuotaExceededError");
        return handle.write(octets, { at });
      },
    };
  };
  await assert.rejects(
    () =>
      migrerVolumeV4VersV5({
        name: NOM,
        cible: "incomplete",
        cle: CLE_DE_TEST,
        openHandle: ouvrirAvecCoupure,
      }),
    { code: CODES.quotaExceeded },
  );
  await assert.rejects(
    () => openOpfsVolume({ ...LIRE, name: "incomplete", openHandle: support.openHandle }),
    { code: CODES.volumeIncomplet },
  );
  await migrer("convertie");
  assert.deepEqual(support.snapshot(NOM), original);
  const migre = await openOpfsVolume({
    ...LIRE,
    name: "convertie",
    openHandle: support.openHandle,
  });
  try {
    assert.deepEqual(await migre.read(0, 512), ANCIEN);
    assert.deepEqual(await migre.read(512, 512), BLANC);
    assert.deepEqual(await migre.read(TAILLE - 512, 512), NOUVEAU);
    assert.equal(migre.scellementsCumules.volume, 2);
    assert.equal(offsetDeSceau(migre.disposition, 0), 512);
  } finally {
    await migre.close();
  }
});

test("un instantané privé v5 reste lié à la même région après réouverture et périt après écriture", async () => {
  const { support } = await preparer();
  const ouvrir = () => openOpfsVolume({ ...LIRE, openHandle: support.openHandle });
  const image = new Uint8Array(32);
  const backend = await ouvrir();
  const etat = await etatPresentDuVolume(backend, image);
  const liaison = { ...etat, volume: backend.identifiantVolume, longueurEtat: NOUVEAU.length };
  const scelle = await backend.chiffre.scellement.scellerInstantane(liaison, NOUVEAU);
  const corps = new Uint8Array([...scelle.chiffre, ...scelle.etiquette]);
  await backend.close();
  const relu = await ouvrir();
  try {
    const actuel = await etatPresentDuVolume(relu, image);
    assert.deepEqual(actuel, etat);
    assert.deepEqual(
      await relu.chiffre.scellement.ouvrirInstantane(
        { ...liaison, ...actuel },
        scelle.nonce,
        corps,
        { sel: scelle.sel },
      ),
      NOUVEAU,
    );
    await relu.write(512, ANCIEN);
    await relu.flush();
    await relu.generation.pointDeControle();
    const autre = await etatPresentDuVolume(relu, image);
    assert.notDeepEqual(autre.empreinteRegion, etat.empreinteRegion);
    await assert.rejects(() =>
      relu.chiffre.scellement.ouvrirInstantane({ ...liaison, ...autre }, scelle.nonce, corps, {
        sel: scelle.sel,
      }),
    );
  } finally {
    await relu.close();
  }
});

test("une carte partielle ne peut pas se faire passer pour une carte vide", () => {
  assert.throws(() => exigerCarte(Uint8Array.of(0, 0), TAILLE, NOM), {
    code: CODES.generationCorrupt,
  });
  assert.throws(() => exigerCarte(Uint8Array.of(0, 0, 128), TAILLE, NOM), {
    code: CODES.generationCorrupt,
  });
  assert.doesNotThrow(() => exigerCarte(Uint8Array.of(0, 0, 1), TAILLE, NOM));
});
