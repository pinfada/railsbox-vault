import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";

import { empreinteFichier } from "../build-reference-image/manifest.mjs";
import { cheminsDesArtefacts } from "../v86-paths.mjs";
import { demarrerVm } from "../vm/boot-reference.mjs";

const [dossierArtefacts, version] = process.argv.slice(2);
if (!dossierArtefacts || !/^4\.0\.\d+$/.test(version ?? "")) {
  throw new Error("Un dossier d'artefacts et une version Ruby 4.0 sont attendus.");
}
const { guest } = JSON.parse(
  readFileSync(new URL("../build-reference-image/sources.json", import.meta.url), "utf8"),
);
const manifeste = {
  boot: {
    cmdline: guest.cmdline.replace(/\binit=\S+/, "init=/opt/vault/init-ruby.sh"),
    memoryMiB: guest.memoryMiB,
    kernel: "ruby-vmlinuz",
    initrd: "ruby-initrd",
    rootfs: "ruby.ext4",
    paquet: "vide.img",
    graine: "vide.img",
    bios: "seabios.bin",
    vgaBios: "vgabios.bin",
  },
  artifacts: ["ruby.ext4", "vide.img"].map((name) => ({
    name,
    ...empreinteFichier(join(dossierArtefacts, name)),
  })),
};

const chemins = cheminsDesArtefacts();
for (const nom of [manifeste.boot.bios, manifeste.boot.vgaBios]) {
  const source = chemins.get(nom);
  if (!source) throw new Error(`Micrologiciel absent du manifeste v86 : ${nom}`);
  copyFileSync(source, join(dossierArtefacts, nom));
}

const serie = new PassThrough();
const lignes = createInterface({ input: serie });
const vm = await demarrerVm({
  manifeste,
  dossierArtefacts,
  surSerie: (texte) => serie.write(texte),
});
const limite = setTimeout(() => lignes.close(), 6 * 60_000);
try {
  let reussi = false;
  for await (const ligne of lignes) {
    console.log(ligne);
    if (ligne === `ESSAI_RUBY_OK ${version}`) {
      reussi = true;
      break;
    }
    if (ligne.startsWith("ESSAI_RUBY_")) {
      throw new Error(`La sonde Ruby sous v86 a renvoyé : ${ligne}`);
    }
  }
  if (!reussi) throw new Error("Le résultat de la sonde Ruby manque après six minutes.");
} finally {
  clearTimeout(limite);
  await vm.arreter();
  serie.end();
}
