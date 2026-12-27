// Épreuve d'intégration (#165) : l'initramfs de l'image de référence désigne la racine par le
// CÂBLAGE du disque système, et le guest désigne ses disques par leur rôle.
//
// Le noyau nomme `sda` et `sdb` dans l'ordre où la détection asynchrone de chaque disque se termine.
// Sur un hôte ralenti, l'ordre s'inverse de lui-même, et `root=/dev/sda1` désignait alors la
// partition 1 du disque de données : `ALERT! /dev/sda1 does not exist`, puis `(initramfs)`.
//
// L'inversion ne se COMMANDE pas depuis l'hôte : brancher les disques à l'envers changerait le
// câblage, qui est précisément ce que le script lit. La DÉCISION dans les deux ordres de nommage
// est donc tenue par `tests/unit/guest-initramfs-racine.test.mjs`, sur une arborescence factice.
// Cette épreuve tient le reste, sur l'image réelle : le script EST dans l'initramfs, il y TOURNE,
// il lit le vrai `/sys` du noyau 6.1 et y trouve le disque maître ; l'init monte chaque disque selon
// le rôle que l'initramfs a établi, dans l'ordre de nommage que ce boot a reçu, QUEL QU'IL SOIT ;
// l'application répond et son invariant durable est conforme.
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
  "l'initramfs trouve le disque système par son câblage, et le guest monte chaque disque selon son rôle",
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
      surSerie: (texte) => {
        serie += texte;
      },
    });
    try {
      const { sante } = await vm.attendreSante({ delaiTotalMs: BUDGET_BOOT_MS });

      // Le script a tourné et a trouvé le disque maître dans le vrai `/sys`.
      const trouve =
        /\[initramfs\] racine : le disque systeme \(maitre du premier canal\) est (sd[ab])/.exec(
          serie,
        );
      assert.notEqual(trouve, null, "l'initramfs n'a pas désigné le disque système");
      const systeme = trouve[1];
      const donnees = systeme === "sda" ? "sdb" : "sda";
      t.diagnostic(`ordre de nommage de ce boot : systeme=${systeme}, donnees=${donnees}`);

      // L'init a suivi : le paquet vient du disque système, les données de l'autre.
      assert.ok(
        serie.includes(`[init] montage du paquet applicatif /dev/${systeme}2 sur /app`),
        `le paquet n'est pas monté depuis /dev/${systeme}2`,
      );
      assert.ok(
        serie.includes(`[init] montage du disque de donnees /dev/${donnees} sur /app/var`),
        `les données ne sont pas montées depuis /dev/${donnees}`,
      );
      // Les deux relais disent la MÊME chose de l'inversion : ni l'un sans l'autre.
      assert.equal(
        serie.includes(`pas sda : racine /dev/${systeme}1`),
        systeme !== "sda",
        "l'initramfs corrige la racine si, et seulement si, le disque système n'est pas sda",
      );
      assert.equal(
        serie.includes("[init] noms des disques intervertis par le noyau"),
        systeme !== "sda",
        "l'init annonce l'inversion si, et seulement si, elle a eu lieu",
      );
      assert.doesNotMatch(serie, /Gave up waiting for root|\(initramfs\) /);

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
