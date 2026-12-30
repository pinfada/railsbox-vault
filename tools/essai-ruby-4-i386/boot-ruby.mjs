import { copyFileSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";

import { empreinteFichier } from "../build-reference-image/manifest.mjs";
import { cheminsDesArtefacts } from "../v86-paths.mjs";
import { attendreLesNotes, noteListee, pause, preparerUneNote } from "../vm/postgresql-temoin.mjs";
import { demarrerVm } from "../vm/boot-reference.mjs";

const [dossierArtefacts, version, mode = "ruby"] = process.argv.slice(2);
if (
  !dossierArtefacts ||
  !/^(4\.0|3\.3)\.\d+$/.test(version ?? "") ||
  !["ruby", "preuve", "mesure"].includes(mode)
) {
  throw new Error("Un dossier d’artefacts et une version Ruby 3.3 ou 4.0 sont attendus.");
}
const { guest } = JSON.parse(
  readFileSync(new URL("../build-reference-image/sources.json", import.meta.url), "utf8"),
);
const rails = mode !== "ruby";
const manifeste = {
  boot: {
    cmdline: rails
      ? guest.cmdline
      : guest.cmdline.replace(/\binit=\S+/, "init=/opt/vault/init-ruby.sh"),
    memoryMiB: guest.memoryMiB,
    kernel: "ruby-vmlinuz",
    initrd: "ruby-initrd",
    rootfs: "ruby.ext4",
    paquet: rails ? "paquet.ext4" : "vide.img",
    graine: rails ? "graine.ext4" : "vide.img",
    bios: "seabios.bin",
    vgaBios: "vgabios.bin",
  },
};
manifeste.artifacts = [manifeste.boot.rootfs, manifeste.boot.paquet].map((name) => ({
  name,
  ...empreinteFichier(join(dossierArtefacts, name)),
}));

const chemins = cheminsDesArtefacts();
for (const nom of [manifeste.boot.bios, manifeste.boot.vgaBios]) {
  const source = chemins.get(nom);
  if (!source) throw new Error(`Micrologiciel absent du manifeste v86 : ${nom}`);
  copyFileSync(source, join(dossierArtefacts, nom));
}

async function sonderRails() {
  const journal = [];
  // Chaque démarrage reçoit une copie neuve de la graine. La lecture de
  // l’artefact et la composition du disque précèdent le départ de la mesure.
  const donnees = new Uint8Array(readFileSync(join(dossierArtefacts, manifeste.boot.graine)));
  const vm = await demarrerVm({
    manifeste,
    dossierArtefacts,
    donnees,
    autostart: false,
    cmdlineEnPlus: "vault.mesure-memoire=1",
    surJournal: (ligne) => {
      journal.push(ligne);
      console.log(ligne);
    },
  });
  try {
    await vm.attendrePret();
    const depart = performance.now();
    vm.emulateur.run();
    await attendreLesNotes(vm, { delaiMs: 600_000, journal });
    const premierePageMs = Math.round(performance.now() - depart);
    if (mode === "preuve") {
      const libelle = "Note SQLite créée sous v86 pour le ticket 497";
      const formulaire = await preparerUneNote(vm, libelle);
      // Le scaffold SQLite utilise « body ». Le témoin PostgreSQL utilise « libelle ».
      const champs = new URLSearchParams(new TextDecoder().decode(formulaire.corps));
      champs.delete("note[libelle]");
      champs.set("note[body]", libelle);
      const { statut } = await vm.requete("POST", "/notes", {
        ...formulaire,
        corps: new TextEncoder().encode(champs.toString()),
      });
      if (![302, 303].includes(statut) || !(await noteListee(vm, libelle))) {
        throw new Error(`L’écriture SQLite n’a pas été relue après le POST (HTTP ${statut}).`);
      }
      console.log(`PREUVE_RAILS ${version} GET 200 POST ${statut} note relue`);
    } else {
      const depuis = journal.length;
      await pause(20_000);
      const memoire = journal
        .slice(depuis)
        .map((ligne) =>
          ligne.match(/\[mesure\] memoire .*guest_utilise=(\d+).* rails_pss=([1-9]\d*)/),
        )
        .findLast(Boolean);
      if (!memoire) throw new Error("Aucun relevé de mémoire de Rails après la première page.");
      const [, guestKio, railsPssKio] = memoire;
      console.log(
        "RELEVE_RAILS " +
          JSON.stringify({
            version,
            cpu: cpus()[0]?.model,
            premierePageMs,
            runtimeOctets: Number(
              readFileSync(join(dossierArtefacts, "runtime-octets.txt"), "utf8"),
            ),
            guestKio: Number(guestKio),
            railsPssKio: Number(railsPssKio),
          }),
      );
    }
  } finally {
    await vm.arreter();
  }
}

async function sonderRuby() {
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
}

if (rails) await sonderRails();
else await sonderRuby();
