import assert from "node:assert/strict";
import test from "node:test";

import { formeDuDescripteur } from "../../src/coquille/descripteur-applicatif.mjs";
import {
  CLES_DE_LIAISON,
  confronterLaLiaison,
  formeDeLInstantane,
  liaisonPresente,
} from "../../src/vm/instantane-distribue/liaison.mjs";

// LA LIAISON de l'instantané distribué (#349, ADR 0057, décision 2).
//
// Un instantané distribué est une MÉMOIRE de guest prise après un boot de fabrication. Il ne vaut que
// pour exactement le système qui l'a produite : le même rootfs, le même paquet, la même graine, le
// même émulateur, la même mémoire et la même ligne de commande. Un seul écart, et la mémoire décrit
// une machine qui n'est pas celle-ci : la coquille démarre à froid, sans avoir touché au volume.

const hex = (caractere) => caractere.repeat(64);

function descripteur() {
  return {
    descripteurVersion: 3,
    application: { id: "railsbox-vault-reference", version: "1.1.0", schema: "20260919000002" },
    runtime: { version: "0.1.0" },
    prefixeDesArtefacts: "/artifacts/reference-image/",
    rootfs: { nom: "rootfs.ext4.gz", octets: 4096, sha256: hex("a") },
    paquet: { nom: "paquet.ext4.gz", octets: 4096, sha256: hex("b") },
    graine: { nom: "graine.ext4.gz", octets: 8192, sha256: hex("c"), disqueOctets: 8192 },
    boot: {
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoireOctets: 536870912,
      kernel: "vmlinuz",
      initrd: "initrd",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      empreintes: {
        kernel: { sha256: hex("d"), octets: 10 },
        initrd: { sha256: hex("e"), octets: 10 },
        bios: { sha256: hex("f"), octets: 10 },
        vgaBios: { sha256: hex("1"), octets: 10 },
      },
    },
  };
}

const MANIFESTE_V86 = {
  artifacts: [
    { name: "libv86.mjs", sha256: hex("2"), bytes: 1 },
    { name: "v86.wasm", sha256: hex("3"), bytes: 1 },
  ],
};

function presente(surcharge = {}) {
  return {
    ...liaisonPresente({
      descripteur: descripteur(),
      cmdline: descripteur().boot.cmdline,
      manifesteV86: MANIFESTE_V86,
    }),
    ...surcharge,
  };
}

function instantane(liaison = presente()) {
  const morceau = (nom) => ({
    nom,
    octets: 1000,
    sha256: hex("9"),
    compression: "gzip",
    transfertOctets: 500,
  });
  return { etat: morceau("etat.v86.gz"), delta: morceau("delta.bin.gz"), liaison };
}

test("la liaison présente nomme les dix grandeurs qui font une machine", () => {
  assert.deepEqual(Object.keys(presente()).sort(), [...CLES_DE_LIAISON].sort());
  assert.equal(presente().rootfs, hex("a"));
  assert.equal(presente().paquet, hex("b"));
  assert.equal(presente().graine, hex("c"));
  assert.equal(presente().libv86, hex("2"));
  assert.equal(presente().wasm, hex("3"));
  assert.equal(presente().kernel, hex("d"));
  assert.equal(presente().memoireOctets, 536870912);
});

test("une liaison identique est admise", () => {
  assert.equal(confronterLaLiaison(presente(), presente()), null);
});

for (const cle of [
  "rootfs",
  "paquet",
  "graine",
  "libv86",
  "wasm",
  "kernel",
  "initrd",
  "bios",
  "vgaBios",
]) {
  test(`un écart d'empreinte « ${cle} » écarte l'instantané`, () => {
    const motif = confronterLaLiaison(presente(), presente({ [cle]: hex("0") }));
    assert.match(motif, new RegExp(cle));
  });
}

test("un écart de mémoire écarte l'instantané", () => {
  assert.match(
    confronterLaLiaison(presente(), presente({ memoireOctets: 1024 * 1024 * 1024 })),
    /memoireOctets/,
  );
});

test("un écart de ligne de commande écarte l'instantané — y compris un paramètre ajouté", () => {
  const ajoutee = presente({ cmdline: `${presente().cmdline} vault.schema=20260919000002` });
  assert.match(confronterLaLiaison(presente(), ajoutee), /cmdline/);
});

test("une liaison déclarée incomplète est refusée, jamais complétée", () => {
  const { wasm, ...sansWasm } = presente();
  assert.ok(wasm);
  assert.match(confronterLaLiaison(sansWasm, presente()), /wasm/);
});

test("la forme de l'instantané est contrôlée champ par champ", () => {
  assert.equal(formeDeLInstantane(instantane()), null);
  assert.match(formeDeLInstantane(null), /illisible/);
  assert.match(formeDeLInstantane({ ...instantane(), autre: 1 }), /inconnu/);
  const mauvais = instantane();
  mauvais.etat = { ...mauvais.etat, nom: "../etat" };
  assert.match(formeDeLInstantane(mauvais), /etat/);
  const nonCompresse = instantane();
  nonCompresse.delta = { ...nonCompresse.delta, compression: "zstd" };
  assert.match(formeDeLInstantane(nonCompresse), /delta/);
  const sansEmpreinte = instantane({ ...presente(), rootfs: "pas-une-empreinte" });
  assert.match(formeDeLInstantane(sansEmpreinte), /rootfs/);
  const champEnPlus = instantane({ ...presente(), autre: hex("4") });
  assert.match(formeDeLInstantane(champEnPlus), /liaison/);
});

test("le descripteur admet un instantané bien formé et refuse un instantané mal formé", () => {
  assert.equal(formeDuDescripteur({ ...descripteur(), instantane: instantane() }).valide, true);
  const refuse = formeDuDescripteur({ ...descripteur(), instantane: { etat: null } });
  assert.equal(refuse.valide, false);
  assert.match(refuse.motif, /instantané/);
  // Sans instantané, rien ne change : la distribution démarre à froid.
  assert.equal(formeDuDescripteur(descripteur()).valide, true);
});
