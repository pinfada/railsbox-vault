// L'image de référence se fabrique deux fois à l'identique (#212). L'épreuve réelle joue dans la CI
// (`image-reference.yml`) : ici, la comparaison, la datation des inodes et les options des disques.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  comparerManifestes,
  nomStable,
} from "../../tools/build-reference-image/comparer-fabrications.mjs";

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");
const FIGER = fileURLToPath(
  new URL("../../tools/build-reference-image/figer-le-disque.sh", import.meta.url),
);

const manifeste = (generatedAt, empreintes) => ({
  generatedAt,
  boot: {
    graine: "app-1.0.0-graine-11111111.ext4",
    servis: { graine: "app-1.0.0-graine-11111111.ext4.gz" },
  },
  artifacts: Object.entries(empreintes).map(([name, sha256]) => ({ name, sha256 })),
});

test("le préfixe d'empreinte ne fait pas partie du nom d'un artefact", () => {
  assert.equal(nomStable("app-1.0.0-graine-0377d274.ext4.gz"), "app-1.0.0-graine.ext4.gz");
  assert.equal(nomStable("reference-rootfs.ext4"), "reference-rootfs.ext4");
});

test("deux fabrications identiques passent, la graine seule peut différer et c'est dit", () => {
  const { lignes, ecarts } = comparerManifestes(
    manifeste("t1", { "app-1.0.0-aaaaaaaa.ext4": "a", "app-1.0.0-graine-11111111.ext4": "1" }),
    manifeste("t2", { "app-1.0.0-aaaaaaaa.ext4": "a", "app-1.0.0-graine-22222222.ext4": "2" }),
  );
  assert.deepEqual(ecarts, []);
  assert.equal(lignes.filter((ligne) => ligne.startsWith("non promis")).length, 1);
});

test("seule la graine que le manifeste nomme est exclue, pas ce qui lui ressemble", () => {
  const { ecarts } = comparerManifestes(
    manifeste("t1", { "autre-graine.ext4": "a", "app-1.0.0-graine-11111111.ext4": "1" }),
    manifeste("t2", { "autre-graine.ext4": "b", "app-1.0.0-graine-22222222.ext4": "2" }),
  );
  assert.equal(ecarts.length, 1);
  assert.match(ecarts[0], /autre-graine\.ext4/);
});

test("un paquet ou un rootfs qui change, un artefact absent : échec, nom à l'appui", () => {
  const { ecarts } = comparerManifestes(
    manifeste("t1", { "app-1.0.0-aaaaaaaa.ext4": "a", "reference-rootfs.ext4": "r" }),
    manifeste("t2", { "app-1.0.0-bbbbbbbb.ext4": "b" }),
  );
  assert.equal(ecarts.length, 2);
  assert.match(ecarts.join("\n"), /app-1\.0\.0\.ext4[\s\S]*reference-rootfs\.ext4 {2}r \/ absent/);
});

test("une comparaison à vide ou du même manifeste ne passe pas", () => {
  const seul = manifeste("t1", { "reference-rootfs.ext4": "r" });
  assert.equal(comparerManifestes(seul, seul).ecarts.length, 1);
  assert.equal(comparerManifestes(manifeste("t1", {}), manifeste("t2", {})).ecarts.length, 1);
});

/** Joue `figer_les_dates` avec de faux `dumpe2fs` et `debugfs` : aucun système de fichiers. */
function figer(erreurDeDebugfs = "") {
  const doublures = `
    dumpe2fs() {
      printf 'Inode count:              16\\n'
      printf '  Free inodes: 13-14, 16\\n'
    }
    debugfs() {
      cat "$3" >&3
      printf 'debugfs 1.47.0 (5-Feb-2023)\\n' >&2
      printf '%s' "$ERREUR" >&2
    }
    . "$1"
    figer_les_dates image`;
  return spawnSync("bash", ["-c", `set -euo pipefail; ${doublures}`, "bash", FIGER], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    env: { ...process.env, ERREUR: erreurDeDebugfs },
  });
}

test("la racine et chaque inode occupé sont datés, jamais un inode libre ou réservé", () => {
  const resultat = figer();
  assert.equal(resultat.status, 0, resultat.stderr);
  const ordres = resultat.output[3].trim().split("\n");
  const inodes = [...new Set(ordres.map((ordre) => ordre.match(/<(\d+)>/)[1]))];
  assert.deepEqual(inodes, ["2", "11", "12", "15"]);
  assert.equal(ordres.length, 12);
  assert.match(ordres[0], /^set_inode_field <2> atime @1767225600$/);
});

test("un ordre refusé par debugfs arrête la fabrication, bien qu'il rende 0", () => {
  const resultat = figer("set_inode_field: File not found");
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /dates non posées/);
});

test("rootfs et paquet ont des identifiants fixes et distincts ; la graine n'en a pas", () => {
  const scripts = ["systeme-de-fichiers", "paquet-et-graine"].map((nom) =>
    lire(`tools/build-reference-image/fabriquer-${nom}.sh`).replaceAll("\\\n", " "),
  );
  const commandes = scripts.flatMap((script) => script.match(/^.*mke2fs -q .*$/gm));
  assert.equal(commandes.length, 3);
  const [graine, livres] = [true, false].map((estLaGraine) =>
    commandes.filter((commande) => commande.includes("graine.ext4") === estLaGraine),
  );
  for (const commande of livres) {
    assert.match(commande, /^E2FSPROGS_FAKE_TIME=.* -U "\$UUID_(ROOTFS|PAQUET)"/);
    assert.match(commande, /-E "[^"]*(\$ETENDUES|hash_seed=\$HACHAGE_PAQUET)"/);
  }
  // Aucun ricochet sur la graine : ni identifiant, ni date figée, ni réécriture de ses inodes, et
  // la date figée n'est jamais exportée à tout un script.
  assert.doesNotMatch(graine[0], /-U |hash_seed|FAKE_TIME/);
  const figes = scripts.join("").match(/^figer_les_dates .*$/gm);
  assert.deepEqual(figes, [
    'figer_les_dates "/sortie/$NOM.$TYPE"',
    "figer_les_dates /sortie/paquet.ext4",
  ]);
  assert.doesNotMatch(scripts.join("") + readFileSync(FIGER, "utf8"), /export E2FSPROGS|tune2fs/);
  const identifiants = scripts.join("").match(/^(UUID|HACHAGE)_\w+=\S+$/gm);
  assert.equal(new Set(identifiants.map((ligne) => ligne.split("=")[1])).size, 4);
});

test("le fabricant embarque le script de datation", () => {
  for (const fichier of ["diskbuilder.Dockerfile", "diskbuilder.Dockerfile.dockerignore"]) {
    assert.match(lire(`tools/build-reference-image/${fichier}`), /figer-le-disque\.sh/);
  }
});
