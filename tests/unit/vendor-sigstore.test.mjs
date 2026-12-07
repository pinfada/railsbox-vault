/**
 * Le vérificateur Sigstore VENDU (#347, ADR 0059 § 9) : ce que le dépôt sert est exactement ce que
 * le verrou npm et l'outil de construction produisent, et ne contient rien que le navigateur ne
 * sache charger.
 *
 * Ce que ces épreuves tiennent :
 *  - la RECONSTRUCTION (`tools/vendre-sigstore/construire.mjs`) rend l'octet vendu, le manifeste et
 *    les licences — personne n'a retouché le module à la main ;
 *  - le manifeste épingle chaque paquet embarqué à la version ET à l'intégrité du verrou ;
 *  - les dépendances directes sont à version EXACTE (aucun `^`, aucun `~`) ;
 *  - le module est autonome : aucun `import`, aucun `require`, aucun module `node:`, aucun
 *    `process` ; son interface est exactement les cinq noms que le vérificateur emploie ;
 *  - le budget de taille de l'ADR 0059 § 9 est tenu ;
 *  - aucune politique `subjectAlternativeName` (expression régulière non ancrée, ADR 0059 fait 6)
 *    n'est passée à la bibliothèque, et aucune expression régulière ne juge une identité ;
 *  - la racine de confiance embarquée est celle que le manifeste date et empreinte.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import {
  FICHIER_BUNDLE,
  FICHIER_LICENCES,
  FICHIER_MANIFESTE,
  FICHIER_RACINE,
  construire,
  paquetDuChemin,
  paquetsEmbarques,
} from "../../tools/vendre-sigstore/construire.mjs";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const lire = (chemin) => readFile(join(RACINE, chemin), "utf8");
const sha256 = (texte) => createHash("sha256").update(texte).digest("hex");

/** Budget de l'ADR 0059 § 9 : ≈ 54 Kio gzip mesurés par P2 ; 80 Kio est le plafond tenu ici. */
const BUDGET_GZIP = 80 * 1024;

const PAQUETS_ATTENDUS = [
  "@noble/curves",
  "@noble/hashes",
  "@sigstore/bundle",
  "@sigstore/core",
  "@sigstore/protobuf-specs",
  "@sigstore/verify",
  "base64-js",
  "buffer",
  "ieee754",
];

test("la reconstruction rend exactement le module, le manifeste et les licences vendus", async () => {
  const { code, manifeste, licences } = await construire();
  assert.equal(await lire(FICHIER_BUNDLE), code, "module vendu retouché ou périmé");
  assert.equal(await lire(FICHIER_MANIFESTE), `${JSON.stringify(manifeste, null, 2)}\n`);
  assert.equal(await lire(FICHIER_LICENCES), licences);
});

test("le manifeste épingle le module vendu par sa taille et son empreinte, dans le budget", async () => {
  const manifeste = JSON.parse(await lire(FICHIER_MANIFESTE));
  assert.deepEqual(manifeste.contract, { id: "railsbox-vault-vendor-sigstore", version: 1 });
  const [artefact] = manifeste.artefacts;
  const texte = await lire(FICHIER_BUNDLE);
  assert.equal(artefact.sha256, sha256(texte));
  assert.equal(artefact.bytes, Buffer.byteLength(texte));
  assert.ok(
    artefact.gzipBytes <= BUDGET_GZIP,
    `${artefact.gzipBytes} octets gzip > ${BUDGET_GZIP}`,
  );
});

test("chaque paquet embarqué est épinglé à la version et à l'intégrité du verrou npm", async () => {
  const manifeste = JSON.parse(await lire(FICHIER_MANIFESTE));
  const verrou = JSON.parse(await lire("package-lock.json"));
  assert.deepEqual(
    manifeste.paquets.map((p) => p.nom),
    PAQUETS_ATTENDUS,
  );
  for (const paquet of manifeste.paquets) {
    const fiche = verrou.packages[`node_modules/${paquet.nom}`];
    assert.equal(paquet.version, fiche.version, paquet.nom);
    assert.match(paquet.integrite, /^sha512-/u, paquet.nom);
    assert.equal(paquet.integrite, fiche.integrity, paquet.nom);
    assert.ok(paquet.licence, `${paquet.nom} : licence déclarée`);
  }
  assert.equal(manifeste.outil.version, verrou.packages["node_modules/esbuild"].version);
});

test("les licences de chaque paquet embarqué sont livrées avec le module", async () => {
  const licences = await lire(FICHIER_LICENCES);
  for (const nom of PAQUETS_ATTENDUS)
    assert.match(licences, new RegExp(`===== ${nom.replace("/", "\\/")} \\(`, "u"));
  assert.match(licences, /Permission is hereby granted/u, "texte MIT");
  assert.match(licences, /Apache License/u, "texte Apache-2.0");
});

test("les dépendances directes du vérificateur sont à version EXACTE", async () => {
  const { devDependencies } = JSON.parse(await lire("package.json"));
  for (const nom of ["@sigstore/verify", "@noble/curves", "@noble/hashes", "buffer", "esbuild"]) {
    assert.match(devDependencies[nom], /^\d+\.\d+\.\d+$/u, `${nom} : ${devDependencies[nom]}`);
  }
});

test("le module vendu est autonome et son interface est exactement celle qu'on emploie", async () => {
  const texte = await lire(FICHIER_BUNDLE);
  // Analyse statique par esbuild, pas par expression régulière : aucun import, statique ou dynamique.
  const analyse = await build({
    entryPoints: [join(RACINE, FICHIER_BUNDLE)],
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    logLevel: "silent",
  });
  const [sortie] = Object.values(analyse.metafile.outputs);
  assert.deepEqual(sortie.imports, [], "aucun import statique ni dynamique");
  assert.doesNotMatch(texte, /\brequire\s*\(/u);
  assert.doesNotMatch(texte, /["']node:/u);
  assert.doesNotMatch(texte, /\bprocess\./u);
  assert.doesNotMatch(texte, /\/(code|home|tmp)\//u, "aucun chemin de la machine de construction");
  const vendu = await import("../../vendor/sigstore/verificateur-sigstore.mjs");
  assert.deepEqual(Object.keys(vendu).sort(), [
    "TrustedRoot",
    "Verifier",
    "bundleFromJSON",
    "toSignedEntity",
    "toTrustMaterial",
  ]);
});

test("`paquetDuChemin` et `paquetsEmbarques` : paquet nommé, paquet à portée, hors paquet", () => {
  assert.equal(paquetDuChemin("node_modules/@sigstore/core/dist/x.js"), "@sigstore/core");
  assert.equal(paquetDuChemin("node_modules/buffer/index.js"), "buffer");
  assert.equal(paquetDuChemin("a/node_modules/x/node_modules/@y/z/i.js"), "@y/z");
  assert.equal(paquetDuChemin("src/coquille/der-sigstore.mjs"), null);
  assert.deepEqual(
    paquetsEmbarques([
      "node_modules/b/i.js",
      "src/x.mjs",
      "node_modules/a/i.js",
      "node_modules/b/j.js",
    ]),
    ["a", "b"],
  );
});

test("aucune politique `subjectAlternativeName` n'est passée à la bibliothèque, aucune regex ne juge une identité", async () => {
  const fichiers = [];
  const parcourir = async (dossier) => {
    for (const entree of await readdir(join(RACINE, dossier), { withFileTypes: true })) {
      const chemin = `${dossier}/${entree.name}`;
      if (entree.isDirectory()) await parcourir(chemin);
      else if (chemin.endsWith(".mjs")) fichiers.push(chemin);
    }
  };
  await parcourir("src");
  await parcourir("tools/vendre-sigstore");
  assert.ok(fichiers.length > 50);
  for (const chemin of fichiers) {
    const code = (await lire(chemin))
      .split("\n")
      .filter((ligne) => !/^\s*(\/\/|\*|\/\*)/u.test(ligne))
      .join("\n");
    assert.doesNotMatch(code, /\bsubjectAlternativeName\s*:/u, `${chemin} : politique de SAN`);
    // Les fichiers qui parlent à la bibliothèque ne nomment aucune politique (les autres fichiers
    // de `src/` parlent de `Content-Security-Policy`, qui n'a rien à y voir).
    if (/vendor\/sigstore|@sigstore\/verify/u.test(code)) {
      assert.doesNotMatch(code, /\bpolicy\b/iu, `${chemin} : politique de la bibliothèque`);
    }
  }
  const appelants = await Promise.all(fichiers.map(async (c) => [c, await lire(c)]));
  assert.ok(appelants.some(([, t]) => t.includes("vendor/sigstore/verificateur-sigstore.mjs")));
  // L'interface vendue n'exporte ni `policy` ni `PolicyError` : aucune politique n'est joignable.
  const vendu = await import("../../vendor/sigstore/verificateur-sigstore.mjs");
  assert.ok(!("policy" in vendu) && !("PolicyError" in vendu));
});

test("la racine de confiance embarquée est celle que le manifeste empreinte et date", async () => {
  const manifeste = JSON.parse(await lire(FICHIER_MANIFESTE));
  const texte = await lire(FICHIER_RACINE);
  assert.equal(manifeste.racine.fichier, FICHIER_RACINE);
  assert.equal(manifeste.racine.sha256, sha256(texte));
  assert.equal(manifeste.racine.bytes, Buffer.byteLength(texte));
  assert.match(manifeste.racine.obtenueLe, /^\d{4}-\d{2}-\d{2}$/u);
  assert.match(manifeste.racine.obtenuePar, /client TUF complet/u);
  const racine = JSON.parse(texte);
  assert.equal(racine.mediaType, "application/vnd.dev.sigstore.trustedroot+json;version=0.1");
  for (const liste of ["certificateAuthorities", "tlogs", "ctlogs"]) {
    assert.ok(racine[liste].length >= 1, `${liste} non vide`);
  }
});
