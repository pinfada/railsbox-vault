#!/usr/bin/env node
// BANC de l'environnement d'hébergement du coffre (#360, ADR 0057), sous Node, sur l'image réelle.
// Reprend le banc de l'expérience C-K P5 (`tools/vm/experience-p5.mjs`, commit fb34dd2).
//
//   node tools/vm/banc-environnement-hebergeur.mjs [--paquet <dossier>] [--redemarrer]
//                                                 [--connexion-upkeep]
//
// `--paquet` est le dossier qui porte `paquet.json` et ses deux images (par défaut
// `artifacts/reference-image/`, là où `npm run app:paquet` les dépose). Le rootfs, le noyau et
// l'initrd sont ceux de `artifacts/reference-image/` (`npm run image:build`). La graine est LUE EN
// MÉMOIRE : le fichier n'est jamais écrit, et `--redemarrer` relit au second boot ce que le premier a
// laissé, comme après un verrouillage.
//
// Le banc pose `VAULT_SONDE=1` sur la ligne de commande du noyau (Linux la remet à l'init comme
// variable d'environnement) : `guest/sonde-environnement.rb` monte alors `GET /vault/environnement`,
// qui constate les bases, le cache, un job exécuté et le courrier. `--connexion-upkeep` tire en plus
// un mot de passe JETABLE pour Upkeep (`UPKEEP_PASSWORD`) et joue sa connexion. Rien de tout cela
// n'entre dans le paquet ni dans le manifeste publié.
//
// Verdict : code 0 si, à chaque boot, la sonde répond, ne voit qu'une base, fait l'aller-retour du
// cache, voit le job exécuté et, si Action Mailer est chargé, compte au moins un courriel ; code 1 sinon. Le journal du guest est écrit à côté du paquet.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, linkSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { DOSSIER_ARTEFACTS, demarrerVm, pause } from "./boot-reference.mjs";

import {
  creerAssembleurLignes,
  creerAssembleurReponses,
  decouperReponseHttp,
} from "../../src/vm/serial-protocol.mjs";

const EN_LIGNE_DE_COMMANDE = fileURLToPath(import.meta.url) === process.argv[1];

const NAVIGATEUR =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const DELAI_BOOT_MS = 900_000;
const DELAI_SONDE_MS = 5_000;
const ROOTFS = "reference-rootfs.ext4";
const ERREURS = /UndefinedTable|AdapterNotSpecified|Error|ERROR|FATAL/;

const { values: options } = parseArgs({
  args: EN_LIGNE_DE_COMMANDE ? undefined : [],
  options: {
    paquet: { type: "string", default: DOSSIER_ARTEFACTS },
    redemarrer: { type: "boolean", default: false },
    "connexion-upkeep": { type: "boolean", default: false },
  },
});

const texte = (reponse) => new TextDecoder().decode(reponse.corps);

function empreinte(chemin) {
  return {
    byteSize: statSync(chemin).size,
    sha256: createHash("sha256").update(readFileSync(chemin)).digest("hex"),
  };
}

/** Le manifeste du banc : celui du guest, avec le paquet à éprouver. Jamais publié. */
function manifesteDuBanc(paquet) {
  // La composition de hda lit le paquet À CÔTÉ du rootfs : il y est lié, jamais copié.
  if (!existsSync(join(DOSSIER_ARTEFACTS, paquet.image.name))) {
    linkSync(
      join(resolve(options.paquet), paquet.image.name),
      join(DOSSIER_ARTEFACTS, paquet.image.name),
    );
  }
  return {
    boot: {
      cmdline:
        "root=/dev/sda1 rw console=ttyS0 init=/opt/vault/guest-init.sh net.ifnames=0 quiet loglevel=4",
      memoryMiB: 512,
      kernel: "reference-rootfs-vmlinuz",
      initrd: "reference-rootfs-initrd",
      rootfs: ROOTFS,
      paquet: paquet.image.name,
      graine: paquet.graine.name,
      bios: "seabios.bin",
      vgaBios: "vgabios.bin",
    },
    artifacts: [
      { name: ROOTFS, ...empreinte(join(DOSSIER_ARTEFACTS, ROOTFS)) },
      { name: paquet.image.name, byteSize: paquet.image.byteSize, sha256: paquet.image.sha256 },
    ],
  };
}

/** Les en-têtes d'une requête de navigateur, sous l'origine https que sert la coquille. */
function entetes(pot = new Map()) {
  return [
    ["Accept", "text/html"],
    ["User-Agent", NAVIGATEUR],
    ["X-Forwarded-Proto", "https"],
    ...(pot.size > 0 ? [["Cookie", [...pot.values()].join("; ")]] : []),
  ];
}

/** Les cookies d'une réponse, pour la suivante : nom=valeur seulement. */
function garderLesCookies(reponse, pot) {
  for (const [nom, valeur] of reponse.entetesRepetees) {
    if (nom !== "set-cookie") continue;
    const [paire] = valeur.split(";");
    pot.set(paire.split("=")[0], paire);
  }
}

async function attendreRails(vm, debut) {
  while (Date.now() - debut < DELAI_BOOT_MS) {
    try {
      const reponse = await vm.requete("GET", "/up", {
        delaiMs: DELAI_SONDE_MS,
        entetes: entetes(),
      });
      if (reponse.statut === 200) return (Date.now() - debut) / 1000;
    } catch {
      await pause(2000);
    }
  }
  throw new Error(`Rails n'a pas répondu 200 sur /up en ${DELAI_BOOT_MS / 1000} s`);
}

async function connexionUpkeep(vm, motDePasse, rang) {
  const pot = new Map();
  const formulaire = await vm.requete("GET", "/session/new", { entetes: entetes(pot) });
  garderLesCookies(formulaire, pot);
  const jeton = texte(formulaire).match(/name="authenticity_token" value="([^"]+)"/)?.[1] ?? "";
  const corps = new TextEncoder().encode(
    new URLSearchParams({ authenticity_token: jeton, password: motDePasse }).toString(),
  );
  const connexion = await vm.requete("POST", "/session", {
    entetes: [...entetes(pot), ["Content-Type", "application/x-www-form-urlencoded"]],
    corps,
  });
  garderLesCookies(connexion, pot);
  const tableau = await vm.requete("GET", "/", { entetes: entetes(pot) });
  const page = texte(tableau);
  console.log(
    `[boot ${rang}] connexion Upkeep : POST /session ${connexion.statut} → ${connexion.entetes.location ?? "-"}, ` +
      `GET / ${tableau.statut}, UndefinedTable ${/UndefinedTable/.test(page) ? "PRÉSENT" : "absent"}`,
  );
  return tableau.statut === 200 && !/UndefinedTable/.test(page);
}

/** La sonde dit-elle un coffre hébergé ? Une base, un cache qui répond, un job exécuté. */
function verdictDeLaSonde(constat) {
  const ecarts = [];
  if (constat.bases?.length !== 1) ecarts.push(`bases vues : ${JSON.stringify(constat.bases)}`);
  if (constat.cache?.aller_retour !== true) ecarts.push("le cache ne fait pas l'aller-retour");
  if (!constat.jobs?.execute_par) ecarts.push(`aucun job exécuté (${constat.jobs?.adaptateur})`);
  if (
    constat.courrier !== null &&
    !(constat.courrier?.retenus > 0 && constat.courrier.retenus <= 20)
  ) {
    ecarts.push(`nombre de courriels dans la boîte : ${constat.courrier?.retenus}`);
  }
  return ecarts;
}

async function unBoot({ manifeste, graine, cmdline, motDePasse, journal, rang }) {
  const debut = Date.now();
  const vm = await demarrerVm({
    manifeste,
    dossierArtefacts: DOSSIER_ARTEFACTS,
    donnees: graine,
    cmdlineEnPlus: cmdline,
    surJournal: (ligne) => journal.push(`[boot ${rang}] ${ligne}`),
  });
  try {
    const pret = await attendreRails(vm, debut);
    const sonde = await vm.requete("GET", "/vault/environnement", { entetes: entetes() });
    console.log(
      `[boot ${rang}] /up 200 à ${pret.toFixed(1)} s ; sonde ${sonde.statut} : ${texte(sonde)}`,
    );
    const ecarts =
      sonde.statut === 200
        ? verdictDeLaSonde(JSON.parse(texte(sonde)))
        : ["la sonde ne répond pas"];
    if (motDePasse !== null && !(await connexionUpkeep(vm, motDePasse, rang))) {
      ecarts.push("la connexion Upkeep échoue");
    }
    return { rang, pret, ecarts };
  } finally {
    await vm.arreter();
  }
}

async function principal() {
  const dossier = resolve(options.paquet);
  const paquet = JSON.parse(readFileSync(join(dossier, "paquet.json"), "utf8"));
  const motDePasse = options["connexion-upkeep"] ? randomBytes(12).toString("hex") : null;
  const contexte = {
    manifeste: manifesteDuBanc(paquet),
    graine: new Uint8Array(readFileSync(join(dossier, paquet.graine.name))),
    cmdline: ["VAULT_SONDE=1", motDePasse === null ? "" : `UPKEEP_PASSWORD=${motDePasse}`]
      .filter(Boolean)
      .join(" "),
    motDePasse,
    journal: [],
  };
  const boots = [await unBoot({ ...contexte, rang: 1 })];
  if (options.redemarrer) boots.push(await unBoot({ ...contexte, rang: 2 }));

  const sortie = join(dossier, `banc-environnement-${paquet.application.id}.log`);
  writeFileSync(sortie, `${contexte.journal.join("\n")}\n`);
  const erreurs = contexte.journal.filter((ligne) => ERREURS.test(ligne));
  console.log(
    `journal du guest : ${sortie} (${contexte.journal.length} lignes, ${erreurs.length} d'erreur)`,
  );
  for (const ligne of erreurs.slice(0, 15)) console.log(`  ${ligne}`);
  const ecarts = boots.flatMap(({ rang, ecarts: liste }) =>
    liste.map((ecart) => `boot ${rang} : ${ecart}`),
  );
  for (const ecart of ecarts) console.log(`ÉCART ${ecart}`);
  console.log(
    ecarts.length === 0 ? "VERDICT : le coffre héberge l'application." : "VERDICT : écarts.",
  );
  return ecarts.length === 0 ? 0 : 1;
}

/** Une commande CTL à la fois, avec le même assembleur borné que le harnais HTTP. */
function clientControle() {
  let compteur = 0;
  let attente;
  const reponses = creerAssembleurReponses();
  const lignes = creerAssembleurLignes((ligne) => {
    if (!attente || ligne.split(" ", 4)[2] !== attente.id) return;
    const evenement = reponses.traiterLigne(ligne);
    if (!evenement) return;
    const { terminer, refuser, minuterie } = attente;
    attente = undefined;
    clearTimeout(minuterie);
    try {
      if (evenement.type !== "reponse") throw new Error("réponse CTL refusée par le pont");
      terminer(decouperReponseHttp(evenement.octets));
    } catch (erreur) {
      refuser(erreur);
    }
  });
  return {
    recevoir: (fragment) => lignes.ajouter(fragment),
    appeler(vm, op, args) {
      assert.equal(attente, undefined);
      const id = `ctl-courriels-${++compteur}`;
      const charge = Buffer.from(JSON.stringify({ op: `courriels-${op}`, ...args })).toString(
        "base64",
      );
      return new Promise((terminer, refuser) => {
        const minuterie = setTimeout(() => {
          attente = undefined;
          refuser(new Error("aucune réponse CTL courrier"));
        }, 120_000);
        attente = { id, terminer, refuser, minuterie };
        vm.emulateur.serial0_send(`@VLT1 CTL ${id} ${charge}\n`);
      });
    },
  };
}

export async function verifierControleCourriels(manifeste) {
  const journaux = [];
  const temoin = "temoin-courriel-64-kio";
  const temoinJob = "temoin-courriel-en-attente";
  const optionsVm = {
    manifeste,
    cmdlineEnPlus: "VAULT_SONDE=1 VAULT_SONDE_CONTROLE_COURRIELS=1",
    surJournal: (ligne) => journaux.push(ligne),
  };
  async function ouvrir(autostart) {
    const client = clientControle();
    const vm = await demarrerVm({ ...optionsVm, autostart, surSerie: client.recevoir });
    return {
      vm,
      async ctl(op, args) {
        const reponse = await client.appeler(vm, op, args);
        assert.equal(reponse.statut, 200);
        return texte(reponse);
      },
      async agir(action) {
        const reponse = await vm.requete(
          "GET",
          `/vault/environnement/controle-courriels/${action}`,
        );
        assert.equal(reponse.statut, 200);
        return JSON.parse(texte(reponse));
      },
    };
  }

  const froid = await ouvrir(true);
  let etat;
  let identifiant;
  try {
    await froid.vm.attendreSante({ delaiTotalMs: DELAI_BOOT_MS });
    assert.deepEqual(await froid.agir("preparer"), { pret: true });
    const liste = JSON.parse(await froid.ctl("lister"));
    assert.deepEqual(Object.keys(liste), ["ids"]);
    assert.equal(liste.ids.length, 1);
    [identifiant] = liste.ids;
    assert.match(identifiant, /^[0-9]{20}-[0-9a-f]{32}$/);
    const message = JSON.stringify({ texte: temoin }).padEnd(64 * 1024);
    const attendu = `{"message":${message}}`;
    const [complet, depot] = await Promise.all([
      froid.ctl("lire", { id: identifiant }),
      froid.agir("ajouter"),
    ]);
    assert.ok(
      complet === attendu,
      "le message de 64 Kio arrive entier pendant la demande concurrente",
    );
    assert.deepEqual(depot, { en_attente: true });
    const apresDepot = JSON.parse(await froid.ctl("lister")).ids;
    assert.equal(apresDepot.length, 2);
    assert.equal(apresDepot[1], identifiant);
    assert.ok(
      (await froid.ctl("lire", { id: identifiant })) === attendu,
      "l’identifiant relit le même message après le dépôt",
    );
    etat = await froid.vm.capturerEtat();
  } finally {
    await froid.vm.arreter();
  }

  const repris = await ouvrir(false);
  try {
    await repris.vm.attendrePret();
    await repris.vm.restaurerEtat(etat);
    assert.deepEqual(JSON.parse(await repris.ctl("vider")), { vide: true });
    assert.deepEqual(JSON.parse(await repris.ctl("lister")), { ids: [] });
    assert.deepEqual(JSON.parse(await repris.ctl("lire", { id: identifiant })), { message: null });
    assert.deepEqual(await repris.agir("reprendre"), { repris: true });
    const liste = JSON.parse(await repris.ctl("lister"));
    assert.equal(liste.ids.length, 1);
    assert.deepEqual(JSON.parse(await repris.ctl("lire", { id: liste.ids[0] })), {
      message: { texte: temoinJob },
    });
    assert.equal(
      journaux.some((ligne) => ligne.includes(temoin) || ligne.includes(temoinJob)),
      false,
    );
  } finally {
    await repris.vm.arreter();
  }
}

if (EN_LIGNE_DE_COMMANDE) process.exit(await principal());
