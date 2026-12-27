import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import {
  ARTEFACTS_ATTENDUS,
  VERSION_MANIFESTE,
  comparerArtefacts,
  construireManifeste,
  validerManifeste,
} from "../../tools/build-reference-image/manifest-contract.mjs";
import {
  descripteurApplicatif,
  ecrireManifeste,
  optionsDuManifeste,
} from "../../tools/build-reference-image/manifest.mjs";
import { nomServi } from "../../tools/paquet/compression.mjs";

const racineDepot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sources = JSON.parse(
  readFileSync(join(racineDepot, "tools", "build-reference-image", "sources.json"), "utf8"),
);
const invariant = JSON.parse(
  readFileSync(join(racineDepot, "apps", "reference", "vault-invariant.json"), "utf8"),
);

/** @param {number} index */
const empreinte = (index) =>
  String(index)
    .repeat(64)
    .slice(0, 64)
    .replace(/[^0-9a-f]/g, "a");

/** Le contrat du paquet applicatif, tel que `npm run app:paquet` le dépose (#236). */
const paquet = {
  contractVersion: 1,
  generatedAt: "2026-09-17T12:00:00.000Z",
  application: {
    id: invariant.application.id,
    version: invariant.application.version,
    schema: "20260815120000",
  },
  image: {
    name: "railsbox-vault-reference-1.0.0-0123abcd.ext4",
    byteSize: 147849216,
    sha256: "a".repeat(64),
  },
  graine: {
    name: "railsbox-vault-reference-1.0.0-graine-89abcdef.ext4",
    byteSize: 536870912,
    sha256: "b".repeat(64),
    disqueOctets: 536870912,
  },
  exigences: { ruby: "3.3.12", rails: "8.1.3.1", debianSuite: "bookworm" },
  secretKeyBase: { derivation: "chaîne publique" },
  licence: "MIT (RailsBox Vault)",
};

const artefacts = [...ARTEFACTS_ATTENDUS, paquet.image.name, paquet.graine.name].map(
  (name, index) => ({
    name,
    role: "essai",
    byteSize: (index + 1) * 1024,
    sha256: empreinte(index + 1),
    license: "MIT",
    origin: "construction locale",
  }),
);

const manifesteDEssai = () =>
  construireManifeste({
    sources,
    artefacts,
    invariant,
    paquet,
    rails: "8.1.3.1",
    environnement: { os: "linux", node: "22.0.0", docker: "29.0.0" },
    genereLe: "2026-08-23T12:00:00.000Z",
  });

const PREFIXE_SIGNE = "/distributions/github.com/Un-Editeur/mon.app_1/";

test("--prefixe choisit le préfixe du relais dans le descripteur v3", () => {
  const normal = descripteurApplicatif(manifesteDEssai(), "3.0.0");
  assert.equal(normal.prefixeDesArtefacts, "/artifacts/reference-image/");
  const options = optionsDuManifeste(["--prefixe", PREFIXE_SIGNE]);
  const signe = descripteurApplicatif(manifesteDEssai(), "3.0.0", options);
  assert.deepEqual(signe, { ...normal, descripteurVersion: 3, prefixeDesArtefacts: PREFIXE_SIGNE });
});

test("--prefixe refuse tout chemin hors grammaire et toute option ambiguë", () => {
  for (const prefixe of [
    "https://github.com/alice/app/",
    "//distributions/github.com/alice/app/",
    "/artifacts/demo/",
    "/distributions/example.com/alice/app/",
    "/distributions/github.com/alice/app",
    "/distributions/github.com/alice/../",
    "/distributions/github.com/alice/%2e%2e/",
    "/distributions/github.com/alice/a/b/",
    "/distributions/github.com/-alice/app/",
    "/distributions/github.com/alice-/app/",
    "/distributions/github.com/alice/app?query/",
    "/distributions/github.com/alice/app\n/",
  ]) {
    assert.throws(
      () =>
        descripteurApplicatif(
          manifesteDEssai(),
          "3.0.0",
          optionsDuManifeste([`--prefixe=${prefixe}`]),
        ),
      /préfixe refusé/,
      prefixe,
    );
  }
  for (const option of ["--prefixe", "--latest", "--tag"]) {
    for (const argv of [
      [option],
      [`${option}=`],
      [option, "--autre"],
      [option, "x", `${option}=y`],
    ]) {
      assert.throws(() => optionsDuManifeste(argv), new RegExp(option));
    }
  }
});

function fabricationDEssai(t) {
  const dossierArtefacts = mkdtempSync(join(tmpdir(), "manifest-distribution-"));
  t.after(() => rmSync(dossierArtefacts, { recursive: true, force: true }));
  const octets = Buffer.alloc(4096, 1);
  const sha256 = createHash("sha256").update(octets).digest("hex");
  const images = ["reference-rootfs.ext4", paquet.image.name, paquet.graine.name];
  for (const nom of [...ARTEFACTS_ATTENDUS, ...images])
    writeFileSync(join(dossierArtefacts, nom), octets);
  for (const nom of images)
    writeFileSync(join(dossierArtefacts, nomServi(nom, sha256)), gzipSync(octets));
  const avecCompression = (image) => ({ ...image, servi: { name: nomServi(image.name, sha256) } });
  return {
    dossierArtefacts,
    chemin: join(dossierArtefacts, "manifest.json"),
    cheminDescripteur: join(dossierArtefacts, "application.json"),
    paquet: {
      ...paquet,
      image: avecCompression(paquet.image),
      graine: avecCompression(paquet.graine),
    },
  };
}

test("--latest écrit uniquement le tag, dérivé de la version si --tag est omis", (t) => {
  const fabrication = fabricationDEssai(t);
  const latest = join(fabrication.dossierArtefacts, "site", "latest.json");
  const tag = `v${paquet.application.version}`;
  for (const choix of [[], ["--tag", tag]]) {
    ecrireManifeste({
      ...fabrication,
      ...optionsDuManifeste(["--prefixe", PREFIXE_SIGNE, "--latest", latest, ...choix]),
    });
    const descripteur = JSON.parse(readFileSync(fabrication.cheminDescripteur, "utf8"));
    assert.equal(descripteur.prefixeDesArtefacts, PREFIXE_SIGNE);
    assert.equal(
      readFileSync(latest, "utf8"),
      `${JSON.stringify({ tag: `v${descripteur.application.version}` })}\n`,
    );
  }
});

test("un tag invalide ou divergent ne modifie aucun des trois fichiers", (t) => {
  const fabrication = fabricationDEssai(t);
  const latest = join(fabrication.dossierArtefacts, "latest.json");
  const chemins = [fabrication.chemin, fabrication.cheminDescripteur, latest];
  for (const chemin of chemins) writeFileSync(chemin, "avant");
  for (const tag of ["v999.0.0", "v01.1.0", "1.1.0", "v1.1.0-rc.1"]) {
    assert.throws(() => ecrireManifeste({ ...fabrication, latest, tag }), /application.version/);
    for (const chemin of chemins) assert.equal(readFileSync(chemin, "utf8"), "avant");
  }
  assert.throws(
    () => ecrireManifeste({ ...fabrication, latest: fabrication.cheminDescripteur }),
    /chemin distinct/,
  );
});

test("le manifeste construit décrit l'application, la chaîne et le boot", () => {
  const manifeste = manifesteDEssai();

  assert.equal(manifeste.manifestVersion, VERSION_MANIFESTE);
  assert.equal(manifeste.application.id, invariant.application.id);
  assert.equal(manifeste.application.invariantRecordId, invariant.record.id);
  assert.equal(manifeste.application.attachmentSha256, invariant.attachment.sha256);
  assert.equal(manifeste.toolchain.ruby, sources.ruby.version);
  assert.equal(manifeste.boot.cmdline, sources.guest.cmdline);
  assert.match(manifeste.toolchain.images.rootfs, /@sha256:[0-9a-f]{64}$/);
});

test("le manifeste construit est valide et totalise les tailles", () => {
  const manifeste = manifesteDEssai();

  assert.deepEqual(validerManifeste(manifeste), []);
  assert.equal(
    manifeste.totals.byteSize,
    artefacts.reduce((somme, artefact) => somme + artefact.byteSize, 0),
  );
});

test("les artefacts sont ordonnés par nom, quel que soit l'ordre de production", () => {
  const manifeste = construireManifeste({
    sources,
    artefacts: [...artefacts].reverse(),
    invariant,
    paquet,
    rails: "8.1.3.1",
    environnement: {},
    genereLe: "2026-08-23T12:00:00.000Z",
  });

  assert.deepEqual(
    manifeste.artifacts.map((artefact) => artefact.name),
    artefacts
      .map((artefact) => artefact.name)
      .sort((gauche, droite) => gauche.localeCompare(droite)),
  );
});

test("le disque applicatif est un ext4 journalisé, monté avec barrières, et son nom le dit (#209)", () => {
  // Sur ext2, `fsync` ne rend durables ni les bitmaps d'allocation ni les descripteurs de groupe :
  // verrouillé juste après une écriture acquittée, le coffre rouvre un système de fichiers où
  // l'allocation suivante reprend un inode déjà utilisé (#209, EIO mesuré sous v86). Le journal
  // valide ces métadonnées à chaque barrière.
  assert.equal(sources.disk.appDiskFilesystem, "ext4");
  // Depuis #236, le disque de données naît d'une GRAINE : c'est elle qui porte le journal, et c'est
  // elle que le manifeste cite. Le PAQUET, lui, est éphémère et n'en a pas (ADR 0041).
  assert.equal(manifesteDEssai().boot.graine, paquet.graine.name);
  assert.equal(manifesteDEssai().boot.paquet, paquet.image.name);
  assert.equal(manifesteDEssai().donnees.disqueOctets, paquet.graine.disqueOctets);

  const init = readFileSync(
    join(racineDepot, "tools", "build-reference-image", "guest", "guest-init.sh"),
    "utf8",
  );
  const montages = init
    .split("\n")
    .filter((ligne) => /^\s*mount\b.*"\/dev\/\$\{disque_donnees\}"/.test(ligne));
  assert.equal(montages.length, 1, "un seul montage du disque applicatif");
  assert.match(montages[0], /-t ext4\b/);
  assert.doesNotMatch(montages[0], /ext2|nobarrier|barrier=0|data=writeback|noload/);
});

test("l'état du disque de données est observable à chaque boot (revue #211, constat 5)", () => {
  // `errors=continue` laissait un ext4 en erreur écrire encore, si bien que « l'écriture suivante
  // réussit » ne prouvait rien ; et `dmesg -n 1` AVANT le montage rendait muets le rejeu du journal
  // et toute erreur `EXT4-fs`. L'init relève donc l'état après le montage, le dit sur la série et le
  // dépose pour l'application, puis seulement fait taire la console avant le pont.
  const init = readFileSync(
    join(racineDepot, "tools", "build-reference-image", "guest", "guest-init.sh"),
    "utf8",
  );
  const lignes = init.split("\n");
  const rang = (motif) => lignes.findIndex((ligne) => motif.test(ligne));
  const montage = lignes[rang(/^\s*mount\b.*"\/dev\/\$\{disque_donnees\}"/)];

  assert.match(montage, /errors=remount-ro/);
  assert.ok(
    rang(/^\s*dmesg -n 1\b/) > rang(/^\s*mount\b.*"\/dev\/\$\{disque_donnees\}"/),
    "console muette APRÈS le montage",
  );
  assert.ok(rang(/^\s*dmesg -n 1\b/) < rang(/start-app\.sh/), "console muette AVANT l'application");
  assert.ok(
    rang(/^\s*dmesg -n 1\b/) > rang(/errors_count/),
    "état relevé avant de faire taire la console",
  );
  assert.match(init, /\/sys\/fs\/ext4\/\$\{disque_donnees\}\/errors_count/);
  assert.match(init, /EXT4-fs error\|mounting unchecked/);
  // Le relevé porte sur le disque de DONNÉES (/dev/sdb, /app/var) : depuis T1 (#236), il n'y a plus
  // de « disque applicatif », et la série comme la page le nomment pour ce qu'il est.
  assert.match(init, /\/run\/vault-disque-de-donnees/);
  assert.match(init, /\[init\] disque de donnees : /);
  assert.doesNotMatch(init, /disque applicatif/);
});

test("un artefact attendu manquant est refusé", () => {
  const manifeste = manifesteDEssai();
  manifeste.artifacts = manifeste.artifacts.filter(
    (artefact) => artefact.name !== "reference-rootfs.ext4",
  );
  manifeste.totals.byteSize = manifeste.artifacts.reduce((somme, a) => somme + a.byteSize, 0);

  const codes = validerManifeste(manifeste).map((anomalie) => anomalie.code);
  assert.ok(codes.includes("artefact-manquant"));
  assert.ok(codes.includes("boot-incoherent"));
});

test("une empreinte, une licence ou une origine absente est refusée", () => {
  const manifeste = manifesteDEssai();
  manifeste.artifacts[0] = { ...manifeste.artifacts[0], sha256: "court", license: "", origin: "" };

  assert.deepEqual(
    validerManifeste(manifeste)
      .map((anomalie) => anomalie.code)
      .sort(),
    ["empreinte-invalide", "licence-absente", "origine-absente"],
  );
});

test("un total incohérent est refusé : le manifeste ne se contredit pas", () => {
  const manifeste = manifesteDEssai();
  manifeste.totals.byteSize += 1;

  assert.deepEqual(
    validerManifeste(manifeste).map((anomalie) => anomalie.code),
    ["total-incoherent"],
  );
});

test("la comparaison au disque nomme l'artefact absent et l'empreinte divergente", () => {
  const manifeste = manifesteDEssai();
  const observes = new Map(
    manifeste.artifacts.map((artefact) => [
      artefact.name,
      { byteSize: artefact.byteSize, sha256: artefact.sha256 },
    ]),
  );
  observes.delete("seabios.bin");
  observes.set(paquet.image.name, { byteSize: 1, sha256: empreinte(9) });

  const differences = comparerArtefacts(manifeste, observes);
  assert.deepEqual(differences.map((difference) => difference.code).sort(), [
    "artefact-absent",
    "empreinte-differente",
    "taille-differente",
  ]);
});

test("une comparaison sans écart ne rend rien", () => {
  const manifeste = manifesteDEssai();
  const observes = new Map(
    manifeste.artifacts.map((artefact) => [
      artefact.name,
      { byteSize: artefact.byteSize, sha256: artefact.sha256 },
    ]),
  );

  assert.deepEqual(comparerArtefacts(manifeste, observes), []);
});

test("le guest monte le PAQUET sur /app et les DONNÉES sur /app/var (#236)", () => {
  // La séparation du code et des données se joue dans deux lignes de l'init, et elle est la raison
  // d'être de la tranche : la partition 2 du disque système porte le code, éphémère ; le disque de
  // données porte les données, durables. Les deux sont désignés par leur RÔLE (#165) : le noyau peut
  // nommer le disque système `sdb`, et un nom figé monterait alors l'autre disque.
  const init = readFileSync(
    join(racineDepot, "tools", "build-reference-image", "guest", "guest-init.sh"),
    "utf8",
  );
  const lignes = init.split("\n");
  const rang = (motif) => lignes.findIndex((ligne) => motif.test(ligne));

  const MONTAGE_DU_PAQUET = /^\s*mount\b.*"\/dev\/\$\{disque_systeme\}2"/;
  const MONTAGE_DES_DONNEES = /^\s*mount\b.*"\/dev\/\$\{disque_donnees\}"/;
  const paquet = lignes.filter((ligne) => MONTAGE_DU_PAQUET.test(ligne));
  assert.equal(paquet.length, 1, "un seul montage du paquet applicatif");
  assert.match(paquet[0], /\/app\b/);
  assert.doesNotMatch(paquet[0], /\/app\/var/);

  const donnees = lignes.filter((ligne) => MONTAGE_DES_DONNEES.test(ligne));
  assert.equal(donnees.length, 1, "un seul montage du disque de données");
  assert.match(donnees[0], /\/app\/var\b/);
  assert.match(donnees[0], /barrier=1,data=ordered,errors=remount-ro/);

  assert.ok(
    rang(MONTAGE_DU_PAQUET) < rang(MONTAGE_DES_DONNEES),
    "le paquet est monté AVANT les données : /app/var n'existe pas sans lui",
  );
  // Les journaux sur tmpfs : la marge du paquet est réduite, et chaque bloc écrit entre dans le
  // delta en RAM, donc dans l'instantané.
  assert.match(init, /mount -t tmpfs tmpfs \/app\/log/);
  // Le caractère ÉPHÉMÈRE des écritures hors de /app/var est dit DANS le script (exigence de
  // compatibilité du paquet, #210, SECURITY.md).
  assert.match(init, /ephemeres|éphémères/i);
});

test("aucun montage du guest ne dépend du NOM que le noyau donne aux disques (#165)", () => {
  // Le noyau nomme `sda` et `sdb` dans l'ordre où leur détection asynchrone se termine. Un nom figé
  // dans l'init, dans le canal des paramètres ou dans l'initramfs rend le boot aléatoire : c'est le
  // `ALERT! /dev/sda1 does not exist` des nuits du 24 au 26/12/2026.
  const guest = (nom) =>
    readFileSync(join(racineDepot, "tools", "build-reference-image", "guest", nom), "utf8");
  const sansCommentaires = (texte) =>
    texte
      .split("\n")
      .filter((ligne) => !/^\s*#/.test(ligne))
      .join("\n");

  const init = sansCommentaires(guest("guest-init.sh"));
  assert.doesNotMatch(init, /\/dev\/sd[a-z]\d?\b(?!\])/, "l'init ne nomme aucun disque en dur");
  assert.doesNotMatch(init, /ext4\/sd[a-z]\b|EXT4-fs \(sd[a-z]\)/);
  assert.match(init, /\/run\/vault-peripherique-de-donnees/);

  assert.doesNotMatch(guest("canal-parametres.py"), /os\.stat\("\/dev\/sd[a-z]"\)/);

  // L'initramfs corrige la racine quand le disque MAÎTRE du premier canal n'est pas `sda`, par le
  // mécanisme d'initramfs-tools (`/conf/param.conf`), et l'image échoue à se construire s'il n'y
  // est pas. Il lit le CÂBLAGE (adresse SCSI `:0:0:0`), jamais le contenu : un disque de données
  // qui porterait une table de partitions ne doit pas devenir la racine. La décision elle-même est
  // jouée par `guest-initramfs-racine.test.mjs`.
  const racine = guest("initramfs-racine-par-cablage.sh");
  assert.match(racine, /ROOT=\/dev\/\$\{systeme\}1" >> "\$\{PARAM_CONF\}"/);
  assert.match(racine, /PARAM_CONF=\$\{VAULT_RACINE_PARAM_CONF:-\/conf\/param\.conf\}/);
  assert.match(racine, /\/device\/scsi_device\/\*:0:0:0/);
  assert.match(racine, /\[ "\$\{ROOT\}" = "\/dev\/sda1" \] \|\| exit 0/);
  const recette = readFileSync(
    join(racineDepot, "tools", "build-reference-image", "guest.Dockerfile"),
    "utf8",
  );
  assert.match(
    recette,
    /COPY tools\/build-reference-image\/guest\/initramfs-racine-par-cablage\.sh \/etc\/initramfs-tools\/scripts\/local-top\/vault-racine/,
  );
  assert.match(recette, /lsinitramfs .*grep -qx 'scripts\/local-top\/vault-racine'/);
});

test("la ligne de commande du noyau désigne la PREMIÈRE PARTITION, pas le disque nu (#236)", () => {
  // Le disque système est partitionné depuis #236 : `root=/dev/sda` monterait la table de
  // partitions comme si elle était un système de fichiers, et le noyau paniquerait.
  assert.match(sources.guest.cmdline, /\broot=\/dev\/sda1\b/);
  assert.equal(manifesteDEssai().boot.cmdline, sources.guest.cmdline);
});

test("la ligne de commande ne porte aucun rootdelay= : l'initramfs le DORT à chaque boot (#165)", () => {
  // `rootdelay=` n'allonge pas seulement l'attente de la racine (max(30, rootdelay) dans
  // `scripts/local`) : le `init` d'initramfs-tools 0.142 (bookworm) fait d'abord
  // `if [ "$ROOTDELAY" ]; then sleep "$ROOTDELAY"; fi`, sans condition sur le disque. Avec
  // `rootdelay=120`, chaque boot payait 120 s, et `migration-coupee` est tombée 2 fois sur 2
  // (PR #263, run 37075639310).
  const lignes = [sources.guest.cmdline, manifesteDEssai().boot.cmdline];
  for (const ligne of lignes) assert.doesNotMatch(ligne, /(?:^| )rootdelay=/);
});
