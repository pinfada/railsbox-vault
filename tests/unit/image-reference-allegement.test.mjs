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
  const debut = FABRICATION.indexOf('for motif in "$ARBRE"/boot/');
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
    const script = FABRICATION.slice(debut, retrait + 'rm -rf "$ARBRE/boot"'.length).replaceAll(
      "/sortie/",
      "$SORTIE/",
    );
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
