#!/usr/bin/env node
// Construit le vérificateur Sigstore VENDU (#347, ADR 0059 § 9) :
//
//   node tools/vendre-sigstore/construire.mjs            écrit vendor/sigstore/
//   node tools/vendre-sigstore/construire.mjs --verifier ne réécrit rien : échoue si le dépôt diffère
//
// Le dépôt n'a pas de bundler : ce script est le SEUL point par lequel `@sigstore/verify`, ses
// dépendances et `@noble/*` entrent dans ce qui est servi. Il produit un module ESM unique,
// `vendor/sigstore/verificateur-sigstore.mjs`, et `vendor/sigstore/MANIFEST.json` qui épingle :
//
//  - la version et l'intégrité npm de CHAQUE paquet embarqué (lues dans `package-lock.json`) ;
//  - l'empreinte SHA-256 et la taille (brute, gzip) du module produit ;
//  - les fichiers de licence copiés, un par paquet embarqué.
//
// La construction est DÉTERMINISTE : `tests/unit/vendor-sigstore.test.mjs` la rejoue et exige que
// le dépôt porte exactement cet octet. `esbuild` (devDependency épinglée) n'est donc jamais requis
// à l'exécution : il ne sert qu'ici.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";

const RACINE = fileURLToPath(new URL("../../", import.meta.url));
const SORTIE = "vendor/sigstore";
export const FICHIER_BUNDLE = `${SORTIE}/verificateur-sigstore.mjs`;
export const FICHIER_MANIFESTE = `${SORTIE}/MANIFEST.json`;
export const FICHIER_LICENCES = `${SORTIE}/LICENCES.txt`;
export const FICHIER_RACINE = `${SORTIE}/trusted_root.json`;

/**
 * D'où vient la racine embarquée. Elle n'est PAS construite : elle est obtenue par un client TUF
 * complet, puis relue ici. Ce qui suit est le constat du jour de l'obtention, à refaire à chaque
 * rafraîchissement (ADR 0059 § 7 : la CI de publication de la coquille le fera ; cette tranche
 * l'a fait à la main, une fois).
 */
const PROVENANCE_DE_LA_RACINE = Object.freeze({
  obtenueLe: "2026-12-06",
  obtenuePar:
    "client TUF complet `@sigstore/tuf@5.0.2` (tuf-js 6.0.3), cache vide, miroir https://tuf-repo-cdn.sigstore.dev, cible `trusted_root.json`",
  metadonneesTuf: Object.freeze({
    root: { version: 16, expire: "2027-04-22T19:27:31Z" },
    timestamp: { version: 854, expire: "2026-12-13T13:19:42Z" },
    snapshot: { version: 166, expire: "2036-10-04T08:51:19Z" },
    targets: { version: 14, expire: "2036-05-09T09:00:52Z" },
  }),
});

const sha256 = (octets) => createHash("sha256").update(octets).digest("hex");

/** Le nom du paquet npm d'un chemin sous `node_modules`, ou `null` hors d'un paquet. */
export function paquetDuChemin(chemin) {
  const morceaux = chemin.split(sep).join("/").split("/");
  const i = morceaux.lastIndexOf("node_modules");
  if (i === -1) return null;
  const premier = morceaux[i + 1];
  return premier.startsWith("@") ? `${premier}/${morceaux[i + 2]}` : premier;
}

/** Les paquets que le bundle embarque (hors `esbuild` lui-même), triés. */
export function paquetsEmbarques(entrees) {
  return [...new Set(entrees.map(paquetDuChemin).filter(Boolean))].sort();
}

/**
 * Construit le bundle, son manifeste et le fichier de licences. Ne touche pas au disque.
 *
 * @param {{ racine?: string }} [options]
 * @returns {Promise<{ code: string, manifeste: object, licences: string }>}
 */
export async function construire({ racine = RACINE } = {}) {
  const resultat = await build({
    entryPoints: [join(racine, "tools/vendre-sigstore/entree.mjs")],
    absWorkingDir: racine,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    // Lisible et relisible : pas de renommage. Seuls les espaces et la syntaxe sont réduits.
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: "none",
    logLevel: "silent",
    alias: {
      crypto: join(racine, "src/coquille/crypto-sigstore-synchrone.mjs"),
      util: join(racine, "src/coquille/egalite-profonde-sigstore.mjs"),
    },
    // `@sigstore/core` emploie `Buffer` sans l'importer : le bundle le lie au paquet `buffer`.
    // `@sigstore/protobuf-specs`, lui, écrit `globalThis.Buffer.from(…)` : `inject` ne réécrit pas cette
    // forme, et un navigateur ou un Worker n'a pas de `Buffer` global. `define` la lie au même paquet,
    // sans jamais poser de global (relevé par l'épreuve Chromium, #347 tranche 3).
    inject: [join(racine, "tools/vendre-sigstore/buffer-global.mjs")],
    define: { "globalThis.Buffer": "Buffer" },
  });
  const code = resultat.outputFiles[0].text;
  const entrees = Object.keys(resultat.metafile.inputs);
  const verrou = JSON.parse(await readFile(join(racine, "package-lock.json"), "utf8"));
  const embarques = paquetsEmbarques(entrees);
  const paquets = embarques.map((nom) => {
    const fiche = verrou.packages[`node_modules/${nom}`];
    if (!fiche) throw new Error(`le verrou ne connaît pas ${nom}`);
    return {
      nom,
      version: fiche.version,
      integrite: fiche.integrity,
      licence: fiche.license ?? null,
    };
  });
  let licences = "";
  for (const { nom, licence } of paquets) {
    const texte = await lireLicence(racine, nom);
    // Un paquet peut ne livrer aucun fichier (`@sigstore/verify`) : la licence DÉCLARÉE est écrite,
    // le texte intégral est celui d'un paquet voisin de même licence.
    const corps =
      texte === null
        ? `Le paquet ne livre pas de fichier de licence ; licence déclarée par package.json : ${licence}.`
        : texte.trim();
    licences += `===== ${nom} (${licence}) =====\n${corps}\n\n`;
  }
  const octets = Buffer.from(code, "utf8");
  const racineOctets = await readFile(join(racine, FICHIER_RACINE));
  const manifeste = {
    contract: { id: "railsbox-vault-vendor-sigstore", version: 1 },
    note: "Module vendu (#347, ADR 0059 § 9). Produit par `node tools/vendre-sigstore/construire.mjs`, déterministe : `tests/unit/vendor-sigstore.test.mjs` le reconstruit et exige l'octet. Le module est importé par `src/coquille/verificateur-sigstore.mjs` ; son empreinte est gardée par cette épreuve et, une fois publié, par la liste épinglée du Service Worker (ADR 0048 § 3).",
    outil: { bundler: "esbuild", version: verrou.packages["node_modules/esbuild"].version },
    paquets,
    racine: {
      fichier: FICHIER_RACINE,
      bytes: racineOctets.length,
      sha256: sha256(racineOctets),
      ...PROVENANCE_DE_LA_RACINE,
    },
    artefacts: [
      {
        name: "verificateur-sigstore.mjs",
        bytes: octets.length,
        gzipBytes: gzipSync(octets, { level: 9 }).length,
        sha256: sha256(octets),
        licenseFile: FICHIER_LICENCES,
      },
    ],
  };
  return { code, manifeste, licences };
}

async function lireLicence(racine, nom) {
  for (const candidat of ["LICENSE", "LICENSE.md", "LICENSE.txt", "license"]) {
    try {
      return await readFile(join(racine, "node_modules", nom, candidat), "utf8");
    } catch {
      // essai suivant
    }
  }
  return null;
}

async function principal(argv) {
  const { code, manifeste, licences } = await construire();
  const cibles = [
    [FICHIER_BUNDLE, code],
    [FICHIER_MANIFESTE, `${JSON.stringify(manifeste, null, 2)}\n`],
    [FICHIER_LICENCES, licences],
  ];
  if (argv.includes("--verifier")) {
    let ecart = 0;
    for (const [chemin, attendu] of cibles) {
      const present = await readFile(join(RACINE, chemin), "utf8").catch(() => null);
      if (present !== attendu) {
        process.stderr.write(`écart : ${chemin} diffère de la construction\n`);
        ecart = 1;
      }
    }
    process.exitCode = ecart;
    return;
  }
  for (const [chemin, contenu] of cibles) await writeFile(join(RACINE, chemin), contenu);
  const artefact = manifeste.artefacts[0];
  process.stdout.write(
    `${relative(RACINE, join(RACINE, chemin(FICHIER_BUNDLE)))} : ${artefact.bytes} octets, ${artefact.gzipBytes} gzip, sha256 ${artefact.sha256}\n`,
  );
}

const chemin = (c) => dirname(c) + sep + c.split("/").pop();

if (process.argv[1] === fileURLToPath(import.meta.url)) await principal(process.argv.slice(2));
