// Une application que la coquille INSTALLE sans machine virtuelle (#609) : un petit disque, servi par
// interception. Le boot échoue ensuite faute de noyau, mais le coffre a de quoi être sauvegardé.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import { EMPREINTES_DU_BOOT_D_EPREUVE } from "./empreintes-du-boot.mjs";

const OCTETS_DU_DISQUE = 16 * 512;
const GRAINE = Buffer.alloc(OCTETS_DU_DISQUE, 0x42);

/** Une application de banc ; `precedent` : la version d'avant, encore servie. */
export function descripteur({ id = "sauvegarde-test", version = "1.0.0", precedent = null } = {}) {
  const paquet = (lettre) => ({ nom: "p.ext4", octets: 4096, sha256: lettre.repeat(64) });
  return {
    descripteurVersion: 3,
    application: { id, version, schema: "20260101000002" },
    runtime: { version: "0.1.0" },
    rootfs: { nom: "r.ext4", octets: 4096, sha256: "a".repeat(64) },
    paquet: paquet("b"),
    graine: {
      nom: "graine-de-sauvegarde.ext4",
      octets: OCTETS_DU_DISQUE,
      sha256: createHash("sha256").update(GRAINE).digest("hex"),
      disqueOctets: OCTETS_DU_DISQUE,
    },
    ...(precedent === null
      ? {}
      : {
          precedent: {
            application: { id, version: precedent, schema: "20260101000002" },
            paquet: { ...paquet("d"), nom: "p-avant.ext4" },
          },
        }),
    boot: {
      cmdline: "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh",
      memoireOctets: 33554432,
      kernel: "k",
      initrd: "i",
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
      empreintes: EMPREINTES_DU_BOOT_D_EPREUVE,
    },
    prefixeDesArtefacts: "/artifacts/sauvegarde-test/",
  };
}

/** Sert l'application ; `servie.descripteur` se change en cours d'épreuve. */
export async function servirLApplication(contexte) {
  const servie = { descripteur: descripteur() };
  await contexte.route("**/artifacts/application.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(servie.descripteur),
    }),
  );
  await contexte.route("**/artifacts/sauvegarde-test/graine-de-sauvegarde.ext4", (route) =>
    route.fulfill({ status: 200, contentType: "application/octet-stream", body: GRAINE }),
  );
  return servie;
}
