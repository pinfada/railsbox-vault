// Vrai IDE v86, sans boot Linux : PIO asynchrone et état différentiel compatible (#238).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { artefactsV86Absents, cheminsDesArtefacts } from "../../tools/v86-paths.mjs";
import { creerTamponCompose } from "../../src/vm/instantane/tampon-compose.mjs";
import { creerTamponRootfs } from "../../src/vm/instantane/tampon-rootfs.mjs";

const absents = artefactsV86Absents(["libv86.mjs", "v86.wasm"]);
const plan = { octets: 8192, paquet: { debut: 4096, octets: 4096 } };
const prefixe = () => new Uint8Array(4096).fill(7);

async function creerVm(hda) {
  const chemins = cheminsDesArtefacts();
  const { V86 } = await import(pathToFileURL(chemins.get("libv86.mjs")));
  const wasm = await readFile(chemins.get("v86.wasm"));
  const vm = new V86({
    hda,
    memory_size: 16 * 1024 * 1024,
    autostart: false,
    wasm_fn: async (imports) => (await WebAssembly.instantiate(wasm, imports)).instance.exports,
  });
  await new Promise((suite) => vm.add_listener("emulator-ready", suite));
  return vm;
}

function demander(ide, secteur, nombre, commande = 0x20) {
  ide.is_lba = 1;
  ide.lba_low_reg = secteur;
  ide.lba_mid_reg = 0;
  ide.lba_high_reg = 0;
  ide.head = 0;
  ide.sector_count_reg = nombre;
  ide.ata_command(commande);
}

function recevoir(ide, taille) {
  assert.equal(ide.status_reg & 0x80, 0, "IDE n'est plus occupé");
  const sortie = new Uint8Array(taille);
  for (let i = 0; i < taille; i += 2) {
    const mot = ide.read_data(2);
    sortie[i] = mot & 255;
    sortie[i + 1] = mot >>> 8;
  }
  return sortie;
}

test(
  "vrai IDE : lecture croisée, capture drainée, delta RAM ↔ différé et nouvelle lecture après restauration",
  {
    skip: absents.length ? `v86 absent (${absents.join(", ")}) : npm run vm:fetch` : false,
    timeout: 30000,
  },
  async () => {
    let terminer;
    let lectures = 0;
    let suspendre = true;
    const paquet = {
      lire: (_, n) => {
        lectures += 1;
        if (!suspendre) return Promise.resolve(new Uint8Array(n).fill(9));
        return new Promise((suite) => {
          terminer = () => suite(new Uint8Array(n).fill(9));
        });
      },
    };
    const disque = creerTamponCompose(prefixe(), plan, paquet);
    const vm = await creerVm(disque);
    let repris;
    try {
      const ide = vm.v86.cpu.devices.ide.primary.master;
      demander(ide, 7, 2);
      assert.notEqual(ide.status_reg & 0x80, 0);
      await assert.rejects(vm.save_state(), /en cours/);
      suspendre = false;
      terminer();
      await disque.attendreLeRepos();
      assert.deepEqual(
        recevoir(ide, 1024),
        Uint8Array.from({ length: 1024 }, (_, i) => (i < 512 ? 7 : 9)),
      );
      disque.set(511, Uint8Array.of(3, 4), () => {});
      // Vraie commande ATA PIO WRITE, à cheval sur le préfixe et le paquet.
      const ecriture = Uint8Array.from({ length: 1024 }, (_, i) => (i < 512 ? 7 : 9));
      ecriture[511] = 5;
      ecriture[512] = 6;
      demander(ide, 7, 2, 0x30);
      for (let i = 0; i < ecriture.length; i += 2) {
        ide.write_data_port16(ecriture[i] | (ecriture[i + 1] << 8));
      }
      await disque.attendreLeRepos();
      const etat = await vm.save_state();
      assert.equal(lectures, 2, "une lecture PIO et une hydratation COW seulement");
      const ram = creerTamponRootfs(
        Uint8Array.from({ length: 8192 }, (_, i) => (i < 4096 ? 7 : 9)),
      );
      repris = await creerVm(ram);
      await repris.restore_state(etat);
      demander(repris.v86.cpu.devices.ide.primary.master, 0, 2);
      const lu = recevoir(repris.v86.cpu.devices.ide.primary.master, 1024);
      assert.equal(lu[510], 7);
      assert.equal(lu[511], 3);
      assert.equal(lu[512], 4);
      assert.equal(lu[513], 7);
      const retour = await repris.save_state();
      await repris.destroy();
      const differe = creerTamponCompose(prefixe(), plan, {
        lire: async (_, n) => new Uint8Array(n).fill(9),
      });
      repris = await creerVm(differe);
      await repris.restore_state(retour);
      demander(repris.v86.cpu.devices.ide.primary.master, 8, 1);
      await differe.attendreLeRepos();
      assert.deepEqual(
        recevoir(repris.v86.cpu.devices.ide.primary.master, 512),
        Uint8Array.from({ length: 512 }, (_, i) => (i === 0 ? 6 : 9)),
      );
    } finally {
      await vm.destroy();
      await repris?.destroy();
    }
  },
);
