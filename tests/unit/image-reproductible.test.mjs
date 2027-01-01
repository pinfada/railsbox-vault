// L'image de référence se fabrique deux fois à l'identique (#212). L'épreuve réelle joue dans la CI
// (`image-reference.yml`) : ici, la comparaison, la datation des inodes et les options des disques.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { comparerManifestes } from "../../tools/build-reference-image/comparer-fabrications.mjs";

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), "utf8");
const FIGER = fileURLToPath(
  new URL("../../tools/build-reference-image/figer-le-disque.sh", import.meta.url),
);

const COURANTE = "app-1.0.0-graine-11111111.ext4";

function dimensionner(fabricant, travail) {
  const script = lire(`tools/build-reference-image/fabriquer-${fabricant}.sh`);
  const calcul = script.match(/^ *UTILISE_MIB=.*\n *TAILLE_(?:PAQUET_)?MIB=.*$/m);
  assert.ok(calcul, "le fabricant calcule la taille après extraction");
  const commandes = [
    '. "$1"',
    calcul[0],
    'printf "%s\\n" "${TAILLE_PAQUET_MIB:-$TAILLE_MIB}"',
  ].join("\n");
  const resultat = spawnSync("bash", ["-euc", commandes, "bash", FIGER], {
    encoding: "utf8",
    env: {
      ...process.env,
      TRAVAIL: travail,
      ARBRE: join(travail, "racine/app"),
      BLOC: "4096",
      MARGE_POURCENT: "10",
      MARGE_MIB: "64",
      MARGE_PAQUET_POURCENT: "5",
      MARGE_PAQUET_MIB: "16",
    },
  });
  assert.equal(resultat.status, 0, resultat.stderr);
  return Number(resultat.stdout.trim());
}

test(
  "les fabricants gardent la même taille pour un arbre dense ou creux",
  { skip: process.platform !== "linux" },
  () => {
    const dossier = mkdtempSync(join(tmpdir(), "vault-dimension-"));
    try {
      const dense = join(dossier, "dense");
      const creux = join(dossier, "creux");
      for (const travail of [dense, creux]) {
        const app = join(travail, "racine/app");
        mkdirSync(app, { recursive: true });
        writeFileSync(join(app, "donnees"), travail === dense ? Buffer.alloc(2 * 1024 ** 2) : "");
        truncateSync(join(app, "donnees"), 2 * 1024 ** 2);
        linkSync(join(app, "donnees"), join(app, "lien dur"));
        writeFileSync(join(app, "petit\nfichier"), "x");
      }

      for (const [fabricant, taille] of [
        ["systeme-de-fichiers", 67],
        ["paquet-et-graine", 19],
      ]) {
        assert.equal(dimensionner(fabricant, creux), dimensionner(fabricant, dense), fabricant);
        assert.equal(dimensionner(fabricant, dense), taille, "le lien dur partage les mêmes blocs");
      }
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  },
);

/** Un manifeste réduit : des artefacts, et les rôles que `boot` et `precedent` leur donnent. */
const manifeste = (generatedAt, empreintes, { boot = {}, precedent } = {}) => ({
  generatedAt,
  boot,
  ...(precedent === undefined ? {} : { precedent }),
  artifacts: Object.entries(empreintes).map(([name, sha256]) => ({ name, sha256 })),
});

test("deux fabrications identiques passent, la graine seule peut différer et c'est dit", () => {
  const de = (t, graine, empreinte) =>
    manifeste(
      t,
      { "app-1.0.0-aaaaaaaa.ext4": "a", [graine]: empreinte },
      { boot: { paquet: "app-1.0.0-aaaaaaaa.ext4", graine } },
    );
  const { lignes, ecarts } = comparerManifestes(
    de("t1", COURANTE, "1"),
    de("t2", "app-1.0.0-graine-22222222.ext4", "2"),
  );
  assert.deepEqual(ecarts, []);
  assert.equal(lignes.filter((ligne) => ligne.startsWith("non promis boot.graine")).length, 1);
});

test("un paquet précédent de version « 1.0.0-graine » ne passe pas pour la graine", () => {
  const de = (t, suffixe) =>
    manifeste(
      t,
      {
        [`app-1.0.0-graine-${suffixe.repeat(8)}.ext4`]: `graine ${suffixe}`,
        [`app-1.0.0-graine-${suffixe.repeat(7)}f.ext4`]: `paquet ${suffixe}`,
      },
      {
        boot: { graine: `app-1.0.0-graine-${suffixe.repeat(8)}.ext4` },
        precedent: { paquet: `app-1.0.0-graine-${suffixe.repeat(7)}f.ext4` },
      },
    );
  const { ecarts } = comparerManifestes(de("t1", "1"), de("t2", "2"));
  assert.equal(ecarts.length, 1);
  assert.match(ecarts[0], /precedent\.paquet/);
});

test("une graine de version « 1.0.0-deadbeef.rc » reste une graine quand elle change", () => {
  const de = (t, hache) => {
    const graine = `app-1.0.0-deadbeef.rc-graine-${hache}.ext4`;
    return manifeste(t, { [graine]: hache }, { boot: { graine } });
  };
  const { lignes, ecarts } = comparerManifestes(de("t1", "11111111"), de("t2", "22222222"));
  assert.deepEqual(ecarts, []);
  assert.match(lignes[0], /^non promis boot\.graine/);
});

test("un artefact sans rôle connu est comparé, même s'il ressemble à une graine", () => {
  const de = (t, empreinte) => manifeste(t, { "autre-graine.ext4": empreinte });
  const { ecarts } = comparerManifestes(de("t1", "a"), de("t2", "b"));
  assert.equal(ecarts.length, 1);
  assert.match(ecarts[0], /sans rôle autre-graine\.ext4/);
});

test("un rôle qui change, disparaît ou désigne un artefact absent : échec", () => {
  const boot = { paquet: "p.ext4", rootfs: "r.ext4", graine: "g.ext4" };
  const { ecarts } = comparerManifestes(
    manifeste("t1", { "p.ext4": "a", "r.ext4": "r" }, { boot }),
    manifeste("t2", { "p.ext4": "b" }, { boot: { paquet: "p.ext4" } }),
  );
  assert.equal(ecarts.length, 3);
  assert.match(ecarts.join("\n"), /boot\.rootfs[\s\S]*boot\.paquet[\s\S]*boot\.graine/);
});

test("deux artefacts de même nom dans un manifeste : échec", () => {
  const double = manifeste("t1", { "p.ext4": "a" });
  double.artifacts.push({ name: "p.ext4", sha256: "b" });
  const { ecarts } = comparerManifestes(double, manifeste("t2", { "p.ext4": "b" }));
  assert.match(ecarts[0], /deux artefacts « p\.ext4 » dans le manifeste 1/);
});

test("chaque artefact du manifeste commité a un rôle", () => {
  const commite = JSON.parse(lire("tools/build-reference-image/manifest.json"));
  const { lignes, ecarts } = comparerManifestes(commite, { ...commite, generatedAt: "plus tard" });
  assert.deepEqual(ecarts, []);
  assert.equal(lignes.length, commite.artifacts.length);
  assert.ok(lignes.every((ligne) => !ligne.includes("sans rôle")));
});

test("une comparaison à vide ou du même manifeste ne passe pas", () => {
  const seul = manifeste("t1", { "reference-rootfs.ext4": "r" });
  assert.equal(comparerManifestes(seul, seul).ecarts.length, 1);
  assert.equal(comparerManifestes(manifeste("t1", {}), manifeste("t2", {})).ecarts.length, 1);
});

/** Joue `figer_les_dates` avec de faux `dumpe2fs` et `debugfs` : aucun système de fichiers. */
function figer({ dumpe2fs = ["", 0], debugfs = ["", 0] } = {}) {
  const doublures = `
    dumpe2fs() {
      printf 'Inode count:              16\\n'
      printf '  Free inodes: 13-14, 16\\n'
      printf 'dumpe2fs 1.47.0 (5-Feb-2023)\\n%s' "$MESSAGE_DUMPE2FS" >&2
      return "$CODE_DUMPE2FS"
    }
    debugfs() {
      printf 'debugfs 1.47.0 (5-Feb-2023)\\n%s' "$MESSAGE_DEBUGFS" >&2
      [ "$CODE_DEBUGFS" = 0 ] || return "$CODE_DEBUGFS"
      bash -c 'printf "date %s\\n" "$E2FSPROGS_FAKE_TIME"' >&3
      cat "$3" >&3
    }
    . "$1"
    figer_les_dates image || exit $?`;
  // `|| exit` neutralise `set -e` dans la fonction : seuls ses propres contrôles l'arrêtent.
  return spawnSync("bash", ["-c", `set -euo pipefail; ${doublures}`, "bash", FIGER], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      MESSAGE_DUMPE2FS: dumpe2fs[0],
      CODE_DUMPE2FS: String(dumpe2fs[1]),
      MESSAGE_DEBUGFS: debugfs[0],
      CODE_DEBUGFS: String(debugfs[1]),
    },
  });
}

test("la racine et chaque inode occupé sont datés, jamais un inode libre ou réservé", () => {
  const resultat = figer();
  assert.equal(resultat.status, 0, resultat.stderr);
  const [date, ...ordres] = resultat.output[3].trim().split("\n");
  assert.equal(date, "date 1767225600");
  const inodes = [...new Set(ordres.map((ordre) => ordre.match(/<(\d+)>/)[1]))];
  assert.deepEqual(inodes, ["2", "11", "12", "15"]);
  assert.equal(ordres.length, 12);
  assert.match(ordres[0], /^set_inode_field <2> atime @1767225600$/);
});

test("un ordre refusé par debugfs arrête la fabrication, bien qu'il rende 0", () => {
  const resultat = figer({ debugfs: ["set_inode_field: File not found", 0] });
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /File not found[\s\S]*dates non posées/);
});

test("debugfs tué sans un mot arrête la fabrication", () => {
  const resultat = figer({ debugfs: ["", 137] });
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /debugfs a échoué \(code 137\)[\s\S]*dates non posées/);
});

test("dumpe2fs tué, ou qui signale une erreur, arrête avant toute écriture", () => {
  for (const dumpe2fs of [
    ["", 137],
    ["dumpe2fs: Bad magic number", 0],
  ]) {
    const resultat = figer({ dumpe2fs });
    assert.equal(resultat.status, 1);
    assert.match(resultat.stderr, /dumpe2fs a échoué/);
    assert.equal(resultat.output[3], "");
  }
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
