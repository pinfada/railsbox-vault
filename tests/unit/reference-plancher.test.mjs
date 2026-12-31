/**
 * Le PLANCHER SIGNÉ dans le descripteur servi (#347, tranche 3 ; ADR 0059 § 4) : `image:manifest
 * --plancher X.Y.Z` le sérialise dans `application.json`, où la signature du descripteur le couvre.
 * Une version SemVer stricte, jamais supérieure à la version publiée : un plancher au-dessus de soi
 * revendiquerait sa propre révocation. Sans l'option, le descripteur ne change pas d'un octet.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  descripteurApplicatif,
  plancherDesArguments,
} from "../../tools/build-reference-image/manifest.mjs";

const E = (c) => c.repeat(64);

function manifeste(version = "1.4.0") {
  const artefact = (name, byteSize, sha256) => ({ name, byteSize, sha256 });
  return {
    application: { id: "app", version, schema: "s" },
    artifacts: [
      artefact("rootfs.ext4", 10, E("a")),
      artefact("app.ext4", 10, E("b")),
      artefact("graine.ext4", 10, E("c")),
      artefact("vmlinuz", 1, E("1")),
      artefact("initrd.img", 1, E("2")),
      artefact("seabios.bin", 1, E("3")),
      artefact("vgabios.bin", 1, E("4")),
    ],
    boot: {
      rootfs: "rootfs.ext4",
      paquet: "app.ext4",
      graine: "graine.ext4",
      kernel: "vmlinuz",
      initrd: "initrd.img",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      cmdline: "",
      memoryMiB: 1,
    },
    donnees: { disqueOctets: 1 },
  };
}

test("sans plancher, le descripteur n'a pas de champ `plancher` : 100 % compatible", () => {
  const descripteur = descripteurApplicatif(manifeste(), "1.0.0");
  assert.equal("plancher" in descripteur, false);
  assert.deepEqual(descripteur, descripteurApplicatif(manifeste(), "1.0.0", {}));
  assert.deepEqual(descripteur, descripteurApplicatif(manifeste(), "1.0.0", { plancher: null }));
});

test("un plancher SemVer est sérialisé tel quel, au premier niveau du descripteur", () => {
  for (const plancher of ["1.2.0", "0.0.1", "1.4.0", "1.3.0-rc.1"]) {
    const descripteur = descripteurApplicatif(manifeste(), "1.0.0", { plancher });
    assert.equal(descripteur.plancher, plancher);
    assert.equal(JSON.parse(JSON.stringify(descripteur)).plancher, plancher);
  }
});

test("un plancher qui n'est pas du SemVer strict est refusé à la fabrication", () => {
  for (const plancher of [
    "v1.2.0",
    "1.2",
    "01.2.0",
    "1.2.0+x ",
    "",
    " 1.2.0",
    "latest",
    1,
    {},
    [],
  ]) {
    assert.throws(
      () => descripteurApplicatif(manifeste(), "1.0.0", { plancher }),
      /plancher/,
      JSON.stringify(plancher),
    );
  }
});

test("un plancher supérieur à la version publiée est refusé : il revendiquerait sa propre révocation", () => {
  assert.throws(
    () => descripteurApplicatif(manifeste("1.4.0"), "1.0.0", { plancher: "1.4.1" }),
    /supérieur à la version/,
  );
  assert.throws(
    () => descripteurApplicatif(manifeste("1.4.0"), "1.0.0", { plancher: "2.0.0" }),
    /supérieur à la version/,
  );
  assert.throws(
    () => descripteurApplicatif(manifeste("1.4.0-rc.1"), "1.0.0", { plancher: "1.4.0" }),
    /supérieur à la version/,
  );
  assert.equal(
    descripteurApplicatif(manifeste("1.4.0"), "1.0.0", { plancher: "1.4.0" }).plancher,
    "1.4.0",
  );
});

test("`--plancher` se lit sous deux formes ; son absence rend null", () => {
  assert.equal(plancherDesArguments([]), null);
  assert.equal(plancherDesArguments(["--autre"]), null);
  assert.equal(plancherDesArguments(["--plancher", "1.2.0"]), "1.2.0");
  assert.equal(plancherDesArguments(["--plancher=1.2.0"]), "1.2.0");
  assert.equal(plancherDesArguments(["--x", "--plancher=1.2.0", "--y"]), "1.2.0");
});

test("`--plancher` sans valeur, répété ou vide est refusé : jamais un plancher deviné", () => {
  for (const argv of [
    ["--plancher"],
    ["--plancher="],
    ["--plancher", "--autre"],
    ["--plancher=1.0.0", "--plancher=1.1.0"],
    ["--plancher", "1.0.0", "--plancher=1.1.0"],
  ]) {
    assert.throws(() => plancherDesArguments(argv), /plancher/, argv.join(" "));
  }
});
