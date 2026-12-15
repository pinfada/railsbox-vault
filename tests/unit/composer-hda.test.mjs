import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { composerLeDisqueSysteme } from "../../tools/vm/composer-hda.mjs";

function sha256(octets) {
  return createHash("sha256").update(octets).digest("hex");
}

function preparerFixture() {
  const dossier = mkdtempSync(join(tmpdir(), "composer-hda-"));
  const rootfs = Buffer.alloc(1024 * 1024, 0x41);
  const paquet = Buffer.alloc(1024 * 1024, 0x52);
  writeFileSync(join(dossier, "rootfs.img"), rootfs);
  writeFileSync(join(dossier, "paquet.img"), paquet);
  const manifeste = {
    boot: {
      rootfs: "rootfs.img",
      paquet: "paquet.img",
      cmdline: "root=/dev/sda1 rw",
    },
    artifacts: [
      { name: "rootfs.img", byteSize: rootfs.byteLength, sha256: sha256(rootfs) },
      { name: "paquet.img", byteSize: paquet.byteLength, sha256: sha256(paquet) },
    ],
  };
  return { dossier, manifeste, rootfs, paquet };
}

test("composerLeDisqueSysteme compose, réutilise son cache vérifié, puis recompose si altéré", async () => {
  const { dossier, manifeste, rootfs, paquet } = preparerFixture();
  try {
    const premier = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
    assert.equal(premier.recompose, true);
    assert.equal(existsSync(premier.chemin), true);
    const contenu = readFileSync(premier.chemin);
    assert.equal(contenu[510], 0x55);
    assert.equal(contenu[511], 0xaa);
    assert.deepEqual(
      contenu.subarray(premier.plan.rootfs.debut, premier.plan.rootfs.debut + rootfs.byteLength),
      rootfs,
    );
    assert.deepEqual(
      contenu.subarray(premier.plan.paquet.debut, premier.plan.paquet.debut + paquet.byteLength),
      paquet,
    );

    const deuxieme = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
    assert.equal(deuxieme.recompose, false);
    assert.equal(deuxieme.chemin, premier.chemin);

    // Altérer un octet du disque composé doit invalider le cache et recomposer.
    contenu[0] ^= 0xff;
    writeFileSync(premier.chemin, contenu);
    const troisieme = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
    assert.equal(troisieme.recompose, true);
    const restaure = readFileSync(troisieme.chemin);
    assert.equal(restaure[510], 0x55);
    assert.equal(restaure[511], 0xaa);
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("deux compositions concurrentes du même paquet ne tronquent jamais le disque et ne laissent aucun .tmp", async () => {
  const { dossier, manifeste, rootfs, paquet } = preparerFixture();
  try {
    const [a, b] = await Promise.all([
      composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier }),
      composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier }),
    ]);
    assert.equal(a.chemin, b.chemin);
    assert.equal(a.octets, b.octets);

    const contenu = readFileSync(a.chemin);
    assert.equal(contenu.byteLength, a.octets);
    assert.equal(contenu[510], 0x55);
    assert.equal(contenu[511], 0xaa);
    assert.deepEqual(
      contenu.subarray(a.plan.rootfs.debut, a.plan.rootfs.debut + rootfs.byteLength),
      rootfs,
    );
    assert.deepEqual(
      contenu.subarray(a.plan.paquet.debut, a.plan.paquet.debut + paquet.byteLength),
      paquet,
    );

    const fichiers = readdirSync(dossier);
    assert.deepEqual(
      fichiers.filter((nom) => nom.endsWith(".tmp")),
      [],
      "aucun fichier temporaire ne doit subsister",
    );
    const marque = fichiers.find((nom) => nom.endsWith(".json"));
    assert.ok(marque, "le marqueur JSON doit exister");
    const json = JSON.parse(readFileSync(join(dossier, marque), "utf8"));
    assert.equal(json.empreinte, sha256(contenu));
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("une recomposition atomique ne tronque pas l'inode déjà ouvert par un lecteur (v86)", async () => {
  const { dossier, manifeste } = preparerFixture();
  try {
    const premier = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
    const fd = openSync(premier.chemin, "r");
    try {
      // Forcer une recomposition en retirant uniquement la marque JSON.
      const marque = readdirSync(dossier).find((nom) => nom.endsWith(".json"));
      rmSync(join(dossier, marque));
      const deuxieme = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
      assert.equal(deuxieme.recompose, true);

      // Le descripteur ouvert avant la recomposition lit toujours son MBR intact.
      const mbr = Buffer.alloc(512);
      const lus = readSync(fd, mbr, 0, 512, 0);
      assert.equal(lus, 512);
      assert.equal(mbr[510], 0x55);
      assert.equal(mbr[511], 0xaa);
    } finally {
      closeSync(fd);
    }
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("une empreinte source invalide est refusée sans toucher au disque publié ni laisser de .tmp", async () => {
  const { dossier, manifeste } = preparerFixture();
  try {
    const premier = await composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier });
    const empreinteAvant = sha256(readFileSync(premier.chemin));
    const marque = readdirSync(dossier).find((nom) => nom.endsWith(".json"));
    rmSync(join(dossier, marque));

    // Altérer la source paquet.img sur disque sans changer le manifeste.
    writeFileSync(join(dossier, "paquet.img"), Buffer.alloc(1024 * 1024, 0x99));

    await assert.rejects(
      () => composerLeDisqueSysteme({ manifeste, dossierArtefacts: dossier }),
      /paquet refusé/,
    );
    assert.equal(sha256(readFileSync(premier.chemin)), empreinteAvant);
    assert.deepEqual(
      readdirSync(dossier).filter((nom) => nom.endsWith(".tmp")),
      [],
    );
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});
