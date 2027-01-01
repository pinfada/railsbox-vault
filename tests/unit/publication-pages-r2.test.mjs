import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { adresseDe, PREFIXE_ADRESSES_V86 } from "../../src/v86-adresses.mjs";
import { liaisonPresente } from "../../src/vm/instantane-distribue/liaison.mjs";
import { routeDesArtefactsR2 } from "../../tools/pages-r2-route.mjs";
import { ecrireLaDistribution } from "../../tools/preparer-pages-r2.mjs";
import { construireInventaire, empreinte } from "../../tools/publier-inventaire.mjs";
import { ecrireManifesteEpingle } from "../../tools/publier-sources.mjs";
import {
  analyserHeaders,
  enTetesPour,
  rendreFichierHeaders,
  rendreHeadersPourPages,
} from "../../tools/publier-en-tetes.mjs";
import { descripteurDEpreuve } from "./support-coffre-de-la-coquille.mjs";

test("la distribution Pages maintient l’URL du courtier par une réécriture interne de l’application", async (t) => {
  const racine = await mkdtemp(join(tmpdir(), "vault-pages-courtier-"));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const source = join(racine, "source");
  const sortie = join(racine, "sortie");
  const inventaires = [
    { arbre: "coquille", fichiers: [{ chemin: "index.html" }] },
    { arbre: "application", fichiers: [{ chemin: "document-applicatif.html" }] },
  ];
  for (const { arbre, fichiers } of inventaires) {
    const dossier = join(source, arbre);
    await mkdir(dossier, { recursive: true });
    await writeFile(join(dossier, fichiers[0].chemin), `<html>${arbre}</html>`);
    await writeFile(join(dossier, "inventaire.json"), "{}");
  }
  await ecrireLaDistribution(source, sortie, inventaires, {});
  assert.equal(
    await readFile(join(sortie, "application", "_redirects"), "utf8"),
    "/document-applicatif.html /document-applicatif 200\n/cadre/vidage.html /cadre/vidage 200\n",
  );
  assert.equal(
    await readFile(join(sortie, "application", "document-applicatif.html"), "utf8"),
    "<html>application</html>",
  );
  await assert.rejects(readFile(join(sortie, "coquille", "_redirects")), { code: "ENOENT" });
});

async function poserLImage(coquille) {
  const descripteur = descripteurDEpreuve();
  const artefacts = join(coquille, descripteur.prefixeDesArtefacts);
  await mkdir(artefacts, { recursive: true });
  const petit = Buffer.from("artefact");
  for (const morceau of [descripteur.rootfs, descripteur.paquet, descripteur.graine]) {
    Object.assign(morceau, { octets: petit.length, sha256: empreinte(petit) });
    await writeFile(join(artefacts, morceau.nom), petit);
  }
  descripteur.graine.disqueOctets = petit.length;
  for (const role of ["kernel", "initrd", "bios", "vgaBios"]) {
    descripteur.boot.empreintes[role] = { octets: petit.length, sha256: empreinte(petit) };
    await writeFile(join(artefacts, descripteur.boot[role]), petit);
  }
  const morceau = async (nom, brut) => {
    const servi = gzipSync(brut, { level: 0 });
    await writeFile(join(artefacts, nom), servi);
    return {
      nom,
      compression: "gzip",
      octets: brut.length,
      transfertOctets: servi.length,
      sha256: empreinte(brut),
    };
  };
  descripteur.instantane = {
    etat: await morceau("instantane.v86.gz", Buffer.alloc(25 * 1024 ** 2)),
    delta: await morceau("instantane-delta.bin.gz", petit),
    liaison: liaisonPresente({
      descripteur,
      cmdline: descripteur.boot.cmdline,
      manifesteV86: {
        artifacts: ["libv86.mjs", "v86.wasm"].map((name) => ({ name, sha256: empreinte(petit) })),
      },
    }),
  };
  await writeFile(join(coquille, "artifacts/application.json"), JSON.stringify(descripteur));
  return descripteur;
}

async function poserLesEpinglages(coquille) {
  const octets = Buffer.from("runtime v86 de la fixture");
  const sha256 = empreinte(octets);
  const vendeur = join(coquille, "vendor/v86");
  const artefact = join(coquille, adresseDe("v86.wasm", sha256));
  await mkdir(join(vendeur, "artefacts"), { recursive: true });
  await writeFile(
    join(vendeur, "MANIFEST.json"),
    JSON.stringify({ artifacts: [{ name: "v86.wasm", sha256 }] }),
  );
  await ecrireManifesteEpingle(coquille, empreinte);
  await writeFile(artefact, octets);
  for (const nom of ["argon2", "sigstore"]) {
    await cp(new URL(`../../vendor/${nom}/`, import.meta.url), join(coquille, "vendor", nom), {
      recursive: true,
    });
  }
}

test("la préparation Pages route l’état transféré de plus de 25 Mio vers R2 et garde le delta statique", async (t) => {
  const racine = await mkdtemp(join(tmpdir(), "vault-pages-instantane-"));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const source = join(racine, "source");
  const sortie = join(racine, "sortie");
  const coquille = join(source, "coquille");
  const { instantane, prefixeDesArtefacts } = await poserLImage(coquille);
  await poserLesEpinglages(coquille);
  for (const arbre of ["coquille", "application"]) {
    const dossier = join(source, arbre);
    await mkdir(dossier, { recursive: true });
    await writeFile(join(dossier, "_headers"), rendreFichierHeaders(arbre));
    const inventaire = await construireInventaire({
      racine: dossier,
      arbre,
      origine: `https://${arbre}.example`,
      commit: { empreinte: "a".repeat(40), arbreDeTravailPropre: true },
      complet: true,
      banc: false,
      absentes: [],
      exclusions: [],
    });
    await writeFile(join(dossier, "inventaire.json"), JSON.stringify(inventaire));
  }
  const outil = fileURLToPath(new URL("../../tools/preparer-pages-r2.mjs", import.meta.url));
  execFileSync(process.execPath, [outil, source, sortie]);

  const url = prefixeDesArtefacts + instantane.etat.nom;
  const delta = prefixeDesArtefacts + instantane.delta.nom;
  const sha256 = empreinte(await readFile(join(coquille, url)));
  const cle = `sha256/${sha256}`;
  const { objets } = JSON.parse(await readFile(join(sortie, "r2.json"), "utf8"));
  assert.deepEqual(objets, { [url]: { cle, sha256, octets: instantane.etat.transfertOctets } });
  const routes = JSON.parse(await readFile(join(sortie, "coquille", "_routes.json"), "utf8"));
  assert.ok(routes.include.includes(url));
  assert.ok(!routes.include.includes(delta));
  assert.equal(empreinte(await readFile(join(sortie, "r2", cle))), sha256);
  assert.deepEqual(
    await readFile(join(sortie, "coquille", delta)),
    await readFile(join(coquille, delta)),
  );
  await assert.rejects(readFile(join(sortie, "coquille", url)), { code: "ENOENT" });
});

test("Pages reçoit une seule valeur de cache et hérite des en-têtes communs pour v86", () => {
  const source = rendreFichierHeaders("coquille");
  const pages = rendreHeadersPourPages(source);
  const [, blocV86] = pages.split(`${PREFIXE_ADRESSES_V86}*\n`);
  assert.equal(
    blocV86,
    "  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n",
  );
  const chemins = [
    "/index.html",
    "/artifacts/application.json",
    adresseDe("v86.wasm", "a".repeat(64)),
  ];
  for (const chemin of chemins) {
    assert.deepEqual(
      enTetesPour(analyserHeaders(pages), chemin),
      enTetesPour(analyserHeaders(source), chemin),
    );
  }
});

const chemin = "/artifacts/demo/paquet-demo.ext4.gz";
const cle = "sha256/objet-verifie";
const enTetes = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-cache",
  "Content-Encoding": "gzip",
};
const route = routeDesArtefactsR2({ [chemin]: { cle, octets: 3, enTetes } });

function contexte({ cibles = [], method = "GET", url = chemin, get, head } = {}) {
  return {
    request: new Request(`https://coffre.example${url}`, { method }),
    env: {
      VAULT_ARTEFACTS: {
        get:
          get ??
          ((nom) => {
            cibles.push(nom);
            return { size: 3, body: new Response(new Uint8Array([31, 139, 8])).body };
          }),
        head:
          head ??
          ((nom) => {
            cibles.push(nom);
            return { size: 3 };
          }),
      },
    },
    next: () => new Response("statique"),
  };
}

test("les URL hors catalogue conservent le chemin statique sans appel R2", async () => {
  const cibles = [];
  for (const url of [
    "/index.html",
    "/artifacts/application.json",
    chemin + "/suite",
    "/__proto__",
  ]) {
    assert.equal(await (await route(contexte({ cibles, url }))).text(), "statique");
  }
  assert.deepEqual(cibles, []);
});

test("l'objet privé est streamé depuis la clé déclarée avec les en-têtes de la coquille", async () => {
  const cibles = [];
  const reponse = await route(contexte({ cibles, url: chemin + "?cle=autre" }));
  assert.deepEqual(cibles, [cle]);
  assert.equal(reponse.status, 200);
  assert.deepEqual(new Uint8Array(await reponse.arrayBuffer()), Uint8Array.of(31, 139, 8));
  assert.equal(reponse.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(reponse.headers.get("Content-Encoding"), null);
  assert.equal(reponse.headers.get("Cache-Control"), "no-store, no-transform");
  for (const nom of [
    "Content-Security-Policy",
    "Cross-Origin-Resource-Policy",
    "X-Content-Type-Options",
  ]) {
    assert.equal(reponse.headers.get(nom), enTetes[nom]);
  }
});

test("HEAD vérifie l'objet sans lire son contenu et les autres méthodes sont refusées", async () => {
  const cibles = [];
  const head = await route(contexte({ cibles, method: "HEAD", get: assert.fail }));
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.deepEqual(cibles, [cle]);
  const post = await route(contexte({ cibles, method: "POST" }));
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("Allow"), "GET, HEAD");
  assert.deepEqual(cibles, [cle]);
});

test("absence, mauvaise taille et indisponibilité R2 rendent un échec non caché", async () => {
  const cas = [
    [404, () => null],
    [502, () => ({ size: 4, body: new Response("puis").body })],
    [
      503,
      () => {
        throw new Error("détail interne");
      },
    ],
  ];
  for (const [statut, get] of cas) {
    const reponse = await route(contexte({ get }));
    assert.equal(reponse.status, statut);
    assert.equal(reponse.headers.get("Cache-Control"), "no-store, no-transform");
    assert.equal(reponse.body, null);
  }
});
