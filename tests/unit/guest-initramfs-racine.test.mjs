// Le script `local-top` de l'initramfs désigne la racine par le CÂBLAGE (#165).
//
// Il est joué tel quel par `sh`, sur une arborescence factice qui imite `/sys/block` : un dossier
// par disque, `device/scsi_device/<adresse>` pour son câblage, `<nom><n>` pour chaque partition.
// Aucune VM : c'est la DÉCISION que cette épreuve tient — quel disque, quelle racine —, y compris
// dans l'ordre de nommage que le noyau ne donne que par intermittence, et devant un disque de
// données qui se déguise en disque système. Que le script soit dans l'initramfs et qu'il y tourne
// est tenu par `tests/vm/racine-par-cablage.test.mjs`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(RACINE, "tools/build-reference-image/guest/initramfs-racine-par-cablage.sh");
const MAITRE = "0:0:0:0";
const ESCLAVE = "0:0:1:0";
// Une adresse SCSI porte des deux-points, que Windows refuse dans un nom de fichier : l'arborescence
// factice ne s'y écrit pas. Le script ne tourne de toute façon que sous Linux, et la CI y est.
const OPTIONS = {
  skip:
    process.platform === "win32"
      ? "adresse SCSI « h:c:t:l » : nom de fichier interdit sous Windows"
      : false,
};

/** Joue le script sur des disques factices ; rend sa sortie et ce qu'il a écrit dans `param.conf`. */
function jouer(disques, { root = "/dev/sda1" } = {}) {
  const dossier = mkdtempSync(join(tmpdir(), "vault-racine-"));
  try {
    const sysBlock = join(dossier, "block");
    mkdirSync(sysBlock, { recursive: true });
    for (const { nom, adresse, partitions = [] } of disques) {
      mkdirSync(join(sysBlock, nom, "device", "scsi_device", adresse), { recursive: true });
      for (const numero of partitions) mkdirSync(join(sysBlock, nom, `${nom}${numero}`));
    }
    const paramConf = join(dossier, "param.conf");
    const rendu = spawnSync("sh", [SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        ROOT: root,
        VAULT_RACINE_SYS_BLOCK: sysBlock,
        VAULT_RACINE_PARAM_CONF: paramConf,
        VAULT_RACINE_ATTENTE_S: "0",
      },
    });
    return {
      code: rendu.status,
      sortie: rendu.stdout,
      ecrit: existsSync(paramConf) ? readFileSync(paramConf, "utf8") : "",
    };
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

test("noms dans l'ordre habituel : la racine reste /dev/sda1, et le script le dit", OPTIONS, () => {
  const rendu = jouer([
    { nom: "sda", adresse: MAITRE, partitions: [1, 2] },
    { nom: "sdb", adresse: ESCLAVE },
  ]);
  assert.equal(rendu.code, 0);
  assert.equal(rendu.ecrit, "");
  assert.match(rendu.sortie, /le disque systeme \(maitre du premier canal\) est sda\n/);
});

test(
  "noms intervertis par le noyau : la racine suit le disque maître, /dev/sdb1 (#165)",
  OPTIONS,
  () => {
    const rendu = jouer([
      { nom: "sda", adresse: ESCLAVE },
      { nom: "sdb", adresse: MAITRE, partitions: [1, 2] },
    ]);
    assert.equal(rendu.code, 0);
    assert.equal(rendu.ecrit, "ROOT=/dev/sdb1\n");
    assert.match(rendu.sortie, /est sdb, pas sda : racine \/dev\/sdb1/);
  },
);

test(
  "un disque de données qui porte une table de partitions ne devient jamais la racine",
  OPTIONS,
  () => {
    // Le contenu du disque de données appartient à la personne ou à une sauvegarde restaurée : deux
    // partitions écrites dans ses premiers octets ne doivent pas le faire passer pour le système.
    const deguiseEnSda = jouer([
      { nom: "sda", adresse: ESCLAVE, partitions: [1, 2] },
      { nom: "sdb", adresse: MAITRE, partitions: [1, 2] },
    ]);
    assert.equal(deguiseEnSda.ecrit, "ROOT=/dev/sdb1\n", "nommé sda, il est écarté");

    const deguiseEnSdb = jouer([
      { nom: "sda", adresse: MAITRE, partitions: [1, 2] },
      { nom: "sdb", adresse: ESCLAVE, partitions: [1, 2] },
    ]);
    assert.equal(deguiseEnSdb.ecrit, "", "nommé sdb, il ne déplace pas la racine");
  },
);

test(
  "sans disque maître, ou sans sa partition 1, le script laisse la racine et ne s'arrête pas en erreur",
  OPTIONS,
  () => {
    for (const disques of [
      [],
      [{ nom: "sda", adresse: ESCLAVE, partitions: [1, 2] }],
      [{ nom: "sda", adresse: MAITRE }],
    ]) {
      const rendu = jouer(disques);
      assert.equal(rendu.code, 0);
      assert.equal(rendu.ecrit, "");
      assert.match(rendu.sortie, /aucun disque maitre avec une partition 1/);
    }
  },
);

test("une racine que la ligne de commande désigne autrement n'est pas touchée", OPTIONS, () => {
  for (const root of ["UUID=0123", "LABEL=racine", "/dev/sdb1"]) {
    const rendu = jouer([{ nom: "sdb", adresse: MAITRE, partitions: [1, 2] }], { root });
    assert.equal(rendu.code, 0);
    assert.equal(rendu.ecrit, "");
    assert.equal(rendu.sortie, "");
  }
});

test("interrogé sur ses prérequis, le script répond et ne décide rien", OPTIONS, () => {
  const rendu = spawnSync("sh", [SCRIPT, "prereqs"], { encoding: "utf8" });
  assert.equal(rendu.status, 0);
  assert.equal(rendu.stdout.trim(), "");
});
