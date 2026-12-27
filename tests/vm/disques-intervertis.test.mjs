// Épreuve d'intégration (#165) : l'image de référence boote quand le noyau nomme le disque système
// `sdb` et le disque de données `sda`.
//
// Le noyau attribue ces noms dans l'ordre où la détection asynchrone de chaque disque se termine.
// Sur un hôte ralenti, l'ordre s'inverse de lui-même, et `root=/dev/sda1` désignait alors la
// partition 1 d'un disque qui n'en a pas : `ALERT! /dev/sda1 does not exist`, puis `(initramfs)`.
// L'inversion spontanée ne se commande pas ; brancher les deux disques À L'ENVERS la produit à coup
// sûr, et c'est ce que fait cette épreuve. Elle exige que le guest ait réellement vu l'inversion —
// sans quoi elle ne prouverait rien — puis que l'application réponde et que l'invariant durable
// soit conforme, c'est-à-dire que le disque de DONNÉES soit bien celui monté sur /app/var.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  CHEMIN_MANIFESTE,
  demarrerVm,
  raisonDIndisponibilite,
} from "../../tools/vm/boot-reference.mjs";

const BUDGET_BOOT_MS = Number.parseInt(process.env.VAULT_VM_BUDGET_MS ?? "1200000", 10);

test(
  "l'image boote et sert ses données quand le noyau nomme le disque système sdb",
  { timeout: BUDGET_BOOT_MS + 300_000 },
  async (t) => {
    const raison = raisonDIndisponibilite();
    if (raison !== null) {
      t.skip(raison);
      return;
    }
    const manifeste = JSON.parse(await readFile(CHEMIN_MANIFESTE, "utf8"));

    let serie = "";
    const vm = await demarrerVm({
      manifeste,
      disquesIntervertis: true,
      surSerie: (texte) => {
        serie += texte;
      },
    });
    try {
      const { sante } = await vm.attendreSante({ delaiTotalMs: BUDGET_BOOT_MS });

      // L'inversion a EU LIEU, et ses deux relais l'ont dite : l'initramfs a corrigé la racine,
      // l'init a désigné les disques par leur rôle.
      assert.match(serie, /\[initramfs\] racine : le disque systeme est sdb/);
      assert.match(
        serie,
        /\[init\] noms des disques intervertis par le noyau : systeme=sdb, donnees=sda/,
      );
      assert.match(serie, /\[init\] montage du paquet applicatif \/dev\/sdb2 sur \/app/);
      assert.match(serie, /\[init\] montage du disque de donnees \/dev\/sda sur \/app\/var/);
      assert.doesNotMatch(serie, /Gave up waiting|\(initramfs\) /);

      assert.equal(sante.app.id, manifeste.application.id);
      assert.equal(sante.database.adapter, "sqlite");

      const reponse = await vm.requete("GET", "/vault/invariant");
      assert.equal(reponse.statut, 200, `/vault/invariant a répondu ${reponse.statut}`);
      const verdict = JSON.parse(new TextDecoder().decode(reponse.corps));
      assert.equal(verdict.status, "conforming");
      assert.equal(verdict.observed.record.id, manifeste.application.invariantRecordId);
    } finally {
      await vm.arreter();
    }
  },
);
