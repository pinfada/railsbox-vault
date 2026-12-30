// Le BANC de l'épreuve E3 (#505, épique #343) : enregistrer, bloc par bloc, ce que PostgreSQL écrit
// sur le disque de données pendant un checkpoint, puis reconstituer le disque tel qu'il est à
// l'instant d'une coupure.
//
// Il s'appuie sur le banc existant (`boot-reference.mjs` pour la machine, `v86-flush-bridge.mjs` pour
// les barrières) et n'ajoute que trois choses :
//
//  1. une CONSOLE du guest (`init=/bin/sh`), pour jouer un script SQL sans modifier l'image. Le
//     début de `guest-init.sh` est joué tel quel : le montage du disque est celui du coffre ;
//  2. la SUITE des écritures, des barrières et des lignes du guest, dans l'ordre où l'hôte les voit ;
//  3. la LECTURE de cette suite : bornes du checkpoint, pages touchées, coupures possibles.
//
// ## Pourquoi reconstituer au lieu d'arrêter la machine au vol
//
// Sous Node, le disque est un tampon que v86 écrit commande après commande. L'arrêter à la commande n
// laisse exactement « disque de départ + les n premières commandes » : c'est ce que `disqueApres`
// refait. On y gagne de voir la FIN du checkpoint, donc de prouver que la coupure la précède, et de
// tirer plusieurs coupures d'un seul passage.

import { ATA, BRIDGE_MODES, installDurabilityBridge } from "../../src/vm/v86-flush-bridge.mjs";
import { demarrerVm, pause } from "./boot-reference.mjs";

/** Une page de PostgreSQL, et le bloc du système de fichiers qui en porte la moitié. */
export const PAGE = 8192;
export const DEMI_PAGE = 4096;

/** Le texte que portent toutes les notes de l'épreuve : il désigne les pages de leur table. */
export const MARQUE_DES_NOTES = "note E3";

const COUPE_DE_L_INIT = "postgresql_refuse=non";

/** Les écritures, barrières et lignes du guest, dans l'ordre. Rend de quoi retirer le pont. */
function enregistrer(vm, suite) {
  const ide = vm.emulateur.v86.cpu.devices.ide;
  const tampon = ide.primary.slave.buffer;
  const ecrire = tampon.set.bind(tampon);
  tampon.set = (offset, octets, rappel) => {
    suite.push({ genre: "ecriture", offset, octets: octets.slice() });
    return ecrire(offset, octets, rappel);
  };
  // Mode `identify` : le disque annonce un cache d'écriture, donc le noyau émet ses FLUSH CACHE comme
  // dans le navigateur. Le pont ne demande au journal que `record`.
  return installDurabilityBridge({
    ideController: ide,
    adapter: tampon,
    mode: BRIDGE_MODES.identify,
    journal: {
      record: (_operation, { command }) => {
        if (command === ATA.cmdFlushCache || command === ATA.cmdFlushCacheExt) {
          suite.push({ genre: "barriere" });
        }
      },
    },
  });
}

async function attendre(condition, { delaiMs, quoi, journal }) {
  const debut = Date.now();
  while (!condition()) {
    if (Date.now() - debut > delaiMs) {
      throw new Error(
        `${quoi} : rien en ${Math.round(delaiMs / 1000)} s ; dernières lignes :\n${journal.slice(-30).join("\n")}`,
      );
    }
    await pause(20);
  }
}

/**
 * Boote `donnees` sur une console, joue le début de `guest-init.sh` puis `script`, et rend ce que le
 * guest a dit et écrit. Le script doit finir par la ligne `@@fin`.
 *
 * @param {{ manifeste: Record<string, any>, donnees: Uint8Array, script: string, delaiMs: number }} options
 */
export async function jouerDansLeGuest({ manifeste, donnees, script, delaiMs }) {
  const suite = [];
  const journal = [];
  let serie = "";
  const vm = await demarrerVm({
    manifeste,
    donnees,
    autostart: false,
    cmdlineEnPlus: "init=/bin/sh",
    surSerie: (fragment) => {
      serie = `${serie}${fragment}`.slice(-4096);
    },
    surJournal: (ligne) => {
      journal.push(ligne);
      suite.push({ genre: "ligne", texte: ligne });
      if (process.env.VAULT_VM_VERBEUX === "1") console.log(`[guest] ${ligne}`);
    },
  });
  let pont = null;
  try {
    await vm.attendrePret();
    pont = enregistrer(vm, suite);
    vm.emulateur.run();
    await attendre(() => /# $/.test(serie), { delaiMs, quoi: "console du guest", journal });

    // Une commande à la fois, chacune acquittée : l'entrée série de v86 est un tampon borné.
    const commander = async (commande) => {
      serie = "";
      vm.emulateur.serial0_send(`${commande}\n`);
      await attendre(() => /# $/.test(serie), { delaiMs: 60_000, quoi: commande, journal });
    };
    await commander("stty -echo");
    const encode = Buffer.from(script, "utf8").toString("base64");
    for (let debut = 0; debut < encode.length; debut += 1000) {
      await commander(`echo ${encode.slice(debut, debut + 1000)} >> /opt/vault/e3.b64`);
    }
    await commander("base64 -d /opt/vault/e3.b64 > /opt/vault/e3.sh");
    // Le vrai init, jusqu'au démarrage de PostgreSQL exclu : mêmes montages, mêmes options.
    await commander(
      `grep -qx ${COUPE_DE_L_INIT} /opt/vault/guest-init.sh && ` +
        `sed '/^${COUPE_DE_L_INIT}$/,$d' /opt/vault/guest-init.sh > /opt/vault/e3-init.sh && ` +
        "echo 'set +e; . /opt/vault/e3.sh; while :; do sleep 3600; done' >> /opt/vault/e3-init.sh",
    );
    vm.emulateur.serial0_send("exec sh /opt/vault/e3-init.sh\n");
    await attendre(() => journal.includes("@@fin"), { delaiMs, quoi: "fin du script", journal });
    return { suite, journal };
  } finally {
    pont?.uninstall();
    await vm.arreter();
  }
}
