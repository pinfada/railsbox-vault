import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const FABRICATION = readFileSync(
  new URL("../../tools/build-reference-image/fabriquer-systeme-de-fichiers.sh", import.meta.url),
  "utf8",
);
const DOCKERFILE = readFileSync(
  new URL("../../tools/build-reference-image/guest.Dockerfile", import.meta.url),
  "utf8",
);

test("/boot est retiré après extraction et avant dimensionnement et mke2fs", () => {
  const debut = FABRICATION.indexOf("BOOT_EXTRAIT=0");
  const retrait = FABRICATION.indexOf('rm -rf "$ARBRE/boot"');
  assert.ok(debut >= 0 && retrait > debut);
  assert.ok(retrait < FABRICATION.indexOf('UTILISE_MIB="'));
  assert.ok(retrait < FABRICATION.indexOf("mke2fs -q"));
  const dossier = mkdtempSync(join(tmpdir(), "vault-boot-"));
  try {
    mkdirSync(join(dossier, "racine/boot"), { recursive: true });
    mkdirSync(join(dossier, "sortie"));
    writeFileSync(join(dossier, "racine/boot/vmlinuz-test"), "noyau");
    writeFileSync(join(dossier, "racine/boot/initrd.img-test"), "initrd");
    const script = FABRICATION.slice(
      debut,
      FABRICATION.indexOf('if [ -z "$TAILLE_MIB" ]'),
    ).replaceAll("/sortie/", "$SORTIE/");
    const resultat = spawnSync("bash", ["-euc", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        ARBRE: join(dossier, "racine"),
        SORTIE: join(dossier, "sortie"),
        NOM: "reference",
      },
    });
    assert.equal(resultat.status, 0, resultat.stderr);
    assert.equal(readFileSync(join(dossier, "sortie/reference-vmlinuz"), "utf8"), "noyau");
    assert.equal(readFileSync(join(dossier, "sortie/reference-initrd"), "utf8"), "initrd");
    assert.deepEqual(readdirSync(join(dossier, "racine")), []);
    mkdirSync(join(dossier, "racine/boot"));
    writeFileSync(join(dossier, "racine/boot/application"), "à garder");
    const sansNoyau = spawnSync("bash", ["-euc", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        ARBRE: join(dossier, "racine"),
        SORTIE: join(dossier, "sortie"),
        NOM: "application",
      },
    });
    assert.equal(sansNoyau.status, 0, sansNoyau.stderr);
    assert.equal(readFileSync(join(dossier, "racine/boot/application"), "utf8"), "à garder");
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("le nettoyage Debian conserve aussi les copyright imbriqués", () => {
  const commandes = DOCKERFILE.match(/find \/usr\/share\/doc[^;\n]+/g);
  assert.equal(commandes?.length, 2);
  const dossier = mkdtempSync(join(tmpdir(), "vault-doc-"));
  try {
    mkdirSync(join(dossier, "paquet/imbrique"), { recursive: true });
    mkdirSync(join(dossier, "autre"));
    for (const nom of [
      "paquet/copyright",
      "paquet/imbrique/copyright",
      "paquet/README",
      "autre/changelog",
    ])
      writeFileSync(join(dossier, nom), nom);
    const script = commandes
      .map((commande) => commande.replace("/usr/share/doc", '"$DOC"'))
      .join("\n");
    const resultat = spawnSync("sh", ["-ec", script], {
      encoding: "utf8",
      env: { ...process.env, DOC: dossier },
    });
    assert.equal(resultat.status, 0, resultat.stderr);
    assert.deepEqual(readdirSync(dossier), ["paquet"]);
    assert.deepEqual(readdirSync(join(dossier, "paquet")), ["copyright", "imbrique"]);
    assert.equal(
      readFileSync(join(dossier, "paquet/imbrique/copyright"), "utf8"),
      "paquet/imbrique/copyright",
    );
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

const SCRIPT_ATTENTE_RACINE = new URL(
  "../../tools/build-reference-image/guest/initramfs-attendre-racine.sh",
  import.meta.url,
).pathname;

test("initramfs-tools embarque le script local-top d'attente bornée de /dev/sda1 sans pata_legacy", () => {
  const copie = DOCKERFILE.indexOf(
    "COPY tools/build-reference-image/guest/initramfs-attendre-racine.sh /etc/initramfs-tools/scripts/local-top/vault-attendre-racine",
  );
  const maj = DOCKERFILE.indexOf("update-initramfs -u -k all");
  assert.ok(
    copie >= 0 && maj > copie,
    "le script local-top doit être copié avant update-initramfs",
  );
  const ligneModules = DOCKERFILE.match(
    /printf '%s\\n' ([^\n]+) > \/etc\/initramfs-tools\/modules/,
  );
  assert.ok(ligneModules, "la liste de modules initramfs-tools doit être présente");
  assert.equal(
    ligneModules[1].includes("pata_legacy"),
    false,
    "pata_legacy ne doit plus être chargé",
  );

  const prereqs = spawnSync("sh", [SCRIPT_ATTENTE_RACINE, "prereqs"], { encoding: "utf8" });
  assert.equal(prereqs.status, 0, prereqs.stderr);
  assert.equal(prereqs.stdout.trim(), "");

  const horsDev = spawnSync("sh", [SCRIPT_ATTENTE_RACINE], {
    encoding: "utf8",
    env: { ...process.env, ROOT: "UUID=test-ignore", VAULT_INITRAMFS_ATTENTE_MAX_S: "1" },
  });
  assert.equal(horsDev.status, 0, horsDev.stderr);

  const absent = spawnSync("sh", [SCRIPT_ATTENTE_RACINE], {
    encoding: "utf8",
    env: { ...process.env, ROOT: "/dev/vault-inexistant-test", VAULT_INITRAMFS_ATTENTE_MAX_S: "1" },
  });
  assert.equal(absent.status, 0, absent.stderr);
});
