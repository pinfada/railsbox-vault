/**
 * Le mode `--avec-image` (#45) : le descripteur ET tout ce qu'il nomme entrent dans l'arbre publié, et rien
 * d'autre — après avoir vérifié l'IDENTITÉ de chaque artefact : l'empreinte DÉCOMPRESSÉE du rootfs, du paquet,
 * de la graine et du paquet PRÉCÉDENT, et celle du noyau, de l'initrd et des deux BIOS.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { liaisonPresente } from "../../src/vm/instantane-distribue/liaison.mjs";
import {
  preparerDistribution,
  verifierDistribution,
} from "../../tools/publier-distribution-signee.mjs";
import * as image from "../../tools/publier-image.mjs";
import { CONTRAT_INVENTAIRE, empreinteDeRacine, relever } from "../../tools/publier-inventaire.mjs";
import { reprendreImage } from "../../tools/reemployer-image-publiee.mjs";
import { lireManifesteV86 } from "../../tools/v86-paths.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

const sha = (octets) => createHash("sha256").update(octets).digest("hex");
const OCTETS = 4096;
const MORCEAUX = ["rootfs", "paquet", "graine", "precedent"];

/**
 * Un descripteur VALIDE dont chaque artefact existe sur un disque jetable. `alterer` remplace le contenu d'un
 * morceau gzip par un AUTRE contenu de même taille décompressée (et `transfertOctets` suit le fichier réel) :
 * seule l'empreinte décompressée peut le voir.
 */
async function racineDEpreuve({ corrompre = null, alterer = null, avecInstantane = false } = {}) {
  const racine = await mkdtemp(join(tmpdir(), "image-"));
  const descripteur = descripteurDEpreuve();
  descripteur.prefixeDesArtefacts = "/artifacts/reference-image/";
  descripteur.application.version = "1.1.0";
  const dossier = join(racine, "artifacts", "reference-image");
  await mkdir(dossier, { recursive: true });
  const morceau = async (cle, nom) => {
    const brut = Buffer.alloc(OCTETS, cle.length);
    const servi = gzipSync(cle === alterer ? Buffer.alloc(OCTETS, 99) : brut);
    await writeFile(join(dossier, nom), servi);
    return {
      nom,
      octets: OCTETS,
      sha256: sha(brut),
      compression: "gzip",
      transfertOctets: servi.byteLength,
    };
  };
  for (const cle of ["rootfs", "paquet", "graine"]) {
    descripteur[cle] = { ...(await morceau(cle, `${cle}.ext4.gz`)) };
  }
  descripteur.graine.disqueOctets = OCTETS;
  descripteur.precedent = {
    application: {
      id: descripteur.application.id,
      version: "1.0.0",
      schema: descripteur.application.schema,
    },
    paquet: await morceau("precedent", "precedent.ext4.gz"),
  };
  for (const [role, nom] of [
    ["kernel", "vmlinuz"],
    ["initrd", "initrd"],
    ["bios", "seabios.bin"],
    ["vgaBios", "vgabios.bin"],
  ]) {
    const contenu = Buffer.from(`boot ${role}`);
    descripteur.boot[role] = nom;
    descripteur.boot.empreintes[role] = { sha256: sha(contenu), octets: contenu.byteLength };
    await writeFile(
      join(dossier, nom),
      role === corrompre ? Buffer.from(`boot ${role}`.replace(/.$/, "X")) : contenu,
    );
  }
  if (avecInstantane) {
    descripteur.instantane = {
      etat: await morceau("etat", "instantane.v86.gz"),
      delta: await morceau("delta", "instantane-delta.bin.gz"),
      liaison: liaisonPresente({
        descripteur,
        cmdline: descripteur.boot.cmdline,
        manifesteV86: lireManifesteV86(),
      }),
    };
  }
  await writeFile(join(dossier, "intrus.ext4"), "image brute que le descripteur ne nomme pas");
  await writeFile(join(racine, "artifacts", "application.json"), JSON.stringify(descripteur));
  return racine;
}

async function copier(t, options) {
  const racine = await racineDEpreuve(options);
  const destination = await mkdtemp(join(tmpdir(), "arbre-"));
  t.after(() =>
    Promise.all([rm(racine, { recursive: true }), rm(destination, { recursive: true })]),
  );
  return { racine, destination, copie: () => image.copierLImage({ racine, destination }) };
}

test("fichiersDeLImage : huit artefacts nommés, une fois chacun, précédent compris", () => {
  const descripteur = descripteurDEpreuve();
  descripteur.precedent = { paquet: { nom: "p", octets: 1, sha256: "d".repeat(64) } };
  const fichiers = image.fichiersDeLImage(descripteur);
  assert.equal(fichiers.length, 8);
  assert.equal(new Set(fichiers.map(({ nom }) => nom)).size, 8);
});

test("copierLImage copie le descripteur et ce qu'il nomme à l'adresse annoncée — et RIEN d'autre", async (t) => {
  const { destination, copie } = await copier(t);
  const { chemins } = await copie();
  const presents = (await readdir(destination, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(destination.length + 1))
    .sort();
  assert.deepEqual(presents, chemins.slice().sort());
  assert.ok(presents.includes("artifacts/application.json"));
  assert.ok(presents.includes("artifacts/reference-image/precedent.ext4.gz"));
  assert.ok(
    !presents.some((chemin) => chemin.includes("intrus")),
    "un fichier non nommé n'est pas publié",
  );
});

test("GitHub Pages reçoit les artefacts vérifiés et les métadonnées côte à côte", async (t) => {
  const { racine, destination } = await copier(t);
  const source = join(racine, "artifacts");
  const site = join(destination, "site");
  const depot = "Un-Editeur/rails-demo";
  const tag = "v1.1.0";
  const contexte = { source, site, depot, tag };
  await assert.rejects(preparerDistribution({ ...contexte, tag: "v1.2.0" }), /application.version/);
  await preparerDistribution(contexte);

  const original = JSON.parse(await readFile(join(source, "application.json"), "utf8"));
  const dossier = join(site, "artifacts");
  assert.deepEqual(JSON.parse(await readFile(join(dossier, "application.json"), "utf8")), {
    ...original,
    prefixeDesArtefacts: `/distributions/github.com/${depot}/`,
  });
  assert.equal(await readFile(join(dossier, "latest.json"), "utf8"), '{"tag":"v1.1.0"}\n');
  const noms = image.fichiersDeLImage(original).map(({ nom }) => nom);
  assert.deepEqual(
    (await readdir(dossier)).sort(),
    ["application.json", "latest.json", ...noms].sort(),
  );
  for (const nom of noms) {
    assert.deepEqual(
      await readFile(join(dossier, nom)),
      await readFile(join(source, "reference-image", nom)),
    );
  }
  await assert.rejects(verifierDistribution(contexte), /application\.json\.sigstore\.json/);
  await writeFile(join(dossier, "application.json.sigstore.json"), "{}");
  await assert.rejects(verifierDistribution(contexte), /Vérification Sigstore refusée/);
});

test("une image altérée bloque la préparation avant l'écriture du descripteur à signer", async (t) => {
  const { racine, destination } = await copier(t, { alterer: "rootfs" });
  const site = join(destination, "site");
  await assert.rejects(
    preparerDistribution({
      source: join(racine, "artifacts"),
      site,
      depot: "alice/demo",
      tag: "v1.1.0",
    }),
    /empreinte décompressée/,
  );
  await assert.rejects(readFile(join(site, "artifacts", "application.json")), { code: "ENOENT" });
});

test("l'état et le delta de l'instantané font partie de l'image publiée (#349)", async (t) => {
  const { destination, racine, copie } = await copier(t, { avecInstantane: true });
  const { chemins } = await copie();
  for (const nom of ["instantane.v86.gz", "instantane-delta.bin.gz"]) {
    const chemin = `artifacts/reference-image/${nom}`;
    assert.ok(chemins.includes(chemin), chemin);
    assert.deepEqual(
      await readFile(join(destination, chemin)),
      await readFile(join(racine, chemin)),
    );
  }
});

test("une empreinte d'instantané incorrecte bloque la publication (#349)", async (t) => {
  const { copie } = await copier(t, { avecInstantane: true, alterer: "delta" });
  await assert.rejects(copie(), /instantane-delta\.bin\.gz.*empreinte décompressée/s);
});

test("un artefact nommé et absent du disque est un refus « source absente », pas un arbre amputé", async (t) => {
  const { racine, copie } = await copier(t);
  await rm(join(racine, "artifacts", "reference-image", "rootfs.ext4.gz"));
  await assert.rejects(copie(), (erreur) => {
    assert.equal(erreur.sourceAbsente, true);
    assert.match(erreur.message, /rootfs\.ext4\.gz/);
    return true;
  });
});

test("un descripteur absent ou une empreinte de boot qui ne correspond pas sont refusés", async (t) => {
  const vide = await mkdtemp(join(tmpdir(), "vide-"));
  t.after(() => rm(vide, { recursive: true }));
  await assert.rejects(
    image.copierLImage({ racine: vide, destination: vide }),
    /Descripteur applicatif absent/,
  );
  const { copie } = await copier(t, { corrompre: "kernel" });
  await assert.rejects(copie(), /vmlinuz/);
});

test("une taille qui ne correspond pas au descripteur est refusée : deux fabrications mêlées", async (t) => {
  const { racine, copie } = await copier(t);
  await writeFile(join(racine, "artifacts", "reference-image", "rootfs.ext4.gz"), "tronqué");
  await assert.rejects(copie(), /rootfs\.ext4\.gz.*octets sur le disque/s);
});

for (const cle of MORCEAUX) {
  test(`une altération de MÊME TAILLE du ${cle} (gzip valide, autre contenu) est refusée par l'empreinte décompressée`, async (t) => {
    const { destination, copie } = await copier(t, { alterer: cle });
    await assert.rejects(copie(), (erreur) => {
      assert.equal(erreur.sourceAbsente, true);
      assert.match(erreur.message, /empreinte décompressée/);
      return true;
    });
    const arbre = await readdir(destination, { recursive: true }).catch(() => []);
    assert.ok(
      !arbre.some((chemin) => String(chemin).endsWith(`${cle}.ext4.gz`)),
      "rien n'est publié avant le refus",
    );
  });
}

test("un gzip tronqué ou illisible est refusé en le nommant, pas par une erreur nue", async (t) => {
  const { racine, copie } = await copier(t);
  const chemin = join(racine, "artifacts", "reference-image", "graine.ext4.gz");
  const servi = gzipSync(Buffer.alloc(OCTETS, 5)).subarray(0, 20);
  await writeFile(chemin, servi);
  const descripteur = JSON.parse(
    await (
      await import("node:fs/promises")
    ).readFile(join(racine, "artifacts", "application.json"), "utf8"),
  );
  descripteur.graine.transfertOctets = servi.byteLength;
  await writeFile(join(racine, "artifacts", "application.json"), JSON.stringify(descripteur));
  await assert.rejects(copie(), /graine\.ext4\.gz/);
});

test("des déclarations CONTRADICTOIRES (même nom, empreintes différentes) sont refusées par le publieur", async (t) => {
  const { racine, copie } = await copier(t);
  const chemin = join(racine, "artifacts", "application.json");
  const descripteur = JSON.parse(await readFile(chemin, "utf8"));
  // Le paquet précédent porte le NOM du paquet courant, avec une AUTRE empreinte : le descripteur est valide
  // (`descripteur-applicatif.mjs` l'accepte), c'est le publieur qui refuse.
  descripteur.precedent.paquet = { ...descripteur.paquet, sha256: "e".repeat(64) };
  await writeFile(chemin, JSON.stringify(descripteur));
  await assert.rejects(copie(), (erreur) => {
    assert.equal(erreur.sourceAbsente, true);
    assert.match(erreur.message, /contradictoires/);
    assert.match(erreur.message, /paquet\.ext4\.gz/);
    return true;
  });
});

test("le MÊME artefact déclaré deux fois à l'identique n'est copié et vérifié qu'une fois", () => {
  const descripteur = descripteurDEpreuve();
  descripteur.precedent = { paquet: { ...descripteur.paquet } };
  const fichiers = image.fichiersDeLImage(descripteur);
  assert.equal(fichiers.length, 7);
  assert.equal(fichiers.filter(({ nom }) => nom === descripteur.paquet.nom).length, 1);
});

test("même nom et même empreinte mais taille servie différente : contradictoire aussi", () => {
  const descripteur = descripteurDEpreuve();
  descripteur.paquet.compression = "gzip";
  descripteur.paquet.transfertOctets = 10;
  descripteur.precedent = { paquet: { ...descripteur.paquet, transfertOctets: 11 } };
  assert.throws(() => image.fichiersDeLImage(descripteur), /contradictoires/);
});

test("la reprise garde les octets servis, instantané compris, et refuse un gzip réencodé", async (t) => {
  const { racine, destination } = await copier(t, { avecInstantane: true });
  const fichiers = await relever(racine);
  const horsBande = {
    contrat: CONTRAT_INVENTAIRE,
    fichiers,
    empreinteDeRacine: empreinteDeRacine(fichiers),
  };
  await writeFile(join(racine, "inventaire.json"), JSON.stringify(horsBande));
  await reprendreImage(racine, horsBande, destination);
  assert.deepEqual(
    await relever(destination),
    fichiers.filter(({ chemin }) => !chemin.endsWith("/intrus.ext4")),
  );

  // Change l’horodatage gzip, sans changer l’ext4 décompressé ni la taille transférée.
  const rootfs = join(racine, "artifacts/reference-image/rootfs.ext4.gz");
  const servi = await readFile(rootfs);
  servi[4] ^= 1;
  await writeFile(rootfs, servi);
  await assert.rejects(reprendreImage(racine, horsBande, destination), /octets.*non conformes/i);
});
