import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { adresseDe, PREFIXE_ADRESSES_V86 } from "../../src/v86-adresses.mjs";
import { routeDesArtefactsR2 } from "../../tools/pages-r2-route.mjs";
import { ecrireLaDistribution } from "../../tools/preparer-pages-r2.mjs";
import {
  analyserHeaders,
  enTetesPour,
  rendreFichierHeaders,
  rendreHeadersPourPages,
} from "../../tools/publier-en-tetes.mjs";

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
    "/document-applicatif.html /document-applicatif 200\n",
  );
  assert.equal(
    await readFile(join(sortie, "application", "document-applicatif.html"), "utf8"),
    "<html>application</html>",
  );
  await assert.rejects(readFile(join(sortie, "coquille", "_redirects")), { code: "ENOENT" });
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
