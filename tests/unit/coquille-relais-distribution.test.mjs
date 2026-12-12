/**
 * Relais de même origine des distributions signées (#347, tranche 4 ; ADR 0059 § 8).
 *
 * Preuve unitaire de :
 *  1. la résolution pure `/distributions/github.com/<owner>/<repo>/<fichier>` →
 *     `https://<owner>.github.io/<repo>/artifacts/<fichier>` (grammaire fermée, refus de toute
 *     redirection, encodage `%`, remontée ou origine tierce) ;
 *  2. le chargeur de la coquille (`recupererParRelais`) : même origine seulement, `redirect: "manual"`,
 *     `credentials: "omit"`, refus des types exécutables et d'une réponse d'origine tierce ;
 *  3. la Pages Function (`routeDesDistributions`) et son émission par `preparer-pages-r2.mjs` :
 *     aucun cookie ni en-tête client transmis, aucune redirection suivie, CSP `default-src 'none'`,
 *     `Content-Type` imposé (`application/json` ou `application/octet-stream`) ;
 *  4. le Service Worker de la coquille (`tools/reserve/sw-coquille.js`) : même garde stricte sur
 *     `/distributions/github.com/**` que sur `/artifacts/**`.
 */

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  enTetesDeReponseDuRelais,
  recupererParRelais,
  resoudreCibleDuRelais,
} from "../../src/coquille/relais-distribution.mjs";
import { routeDesDistributions } from "../../tools/pages-distributions-route.mjs";
import { ecrireLaDistribution } from "../../tools/preparer-pages-r2.mjs";
import { FICHIERS, installe } from "./support-sw-reserve.mjs";

// --- 1. Résolution pure de la cible du relais -----------------------------------------------------

test("`resoudreCibleDuRelais` dérive uniquement `https://<owner>.github.io/<repo>/artifacts/<fichier>`", () => {
  const cas = [
    [
      "/distributions/github.com/Acme/Mon.App/application.json",
      "https://acme.github.io/Mon.App/artifacts/application.json",
      "application/json; charset=utf-8",
    ],
    [
      "/distributions/github.com/acme/appli/application.json.sigstore.json",
      "https://acme.github.io/appli/artifacts/application.json.sigstore.json",
      "application/json; charset=utf-8",
    ],
    [
      "/distributions/github.com/acme/appli/latest.json",
      "https://acme.github.io/appli/artifacts/latest.json",
      "application/json; charset=utf-8",
    ],
    [
      "/distributions/github.com/acme/appli/rootfs-v1.ext4.gz",
      "https://acme.github.io/appli/artifacts/rootfs-v1.ext4.gz",
      "application/octet-stream",
    ],
  ];
  for (const [chemin, urlAmont, contentType] of cas) {
    const resolu = resoudreCibleDuRelais(chemin);
    assert.equal(resolu.ok, true, chemin);
    assert.equal(resolu.urlAmont, urlAmont);
    assert.equal(resolu.contentType, contentType);
  }
});

test("`resoudreCibleDuRelais` refuse tout encodage %, remontée, sous-dossier, hôte tiers ou paramètre", () => {
  const invalides = [
    "",
    "/artifacts/application.json",
    "/distributions/gitlab.com/acme/appli/application.json",
    "/distributions/github.com/acme/appli/",
    "/distributions/github.com/acme/appli",
    "/distributions/github.com/acme/appli/sous/application.json",
    "/distributions/github.com/acme/appli/application.json?foo=1",
    "/distributions/github.com/acme/appli/application.json#hash",
    "/distributions/github.com/acme/appli/%61pplication.json",
    "/distributions/github.com/acme/appli/..%2fsecret",
    "/distributions/github.com/acme/appli/a..b",
    "/distributions/github.com/acme/../application.json",
    "/distributions/github.com/-acme/appli/application.json",
    "/distributions/github.com/acme-/appli/application.json",
    "/distributions/github.com/acme/appli/.hidden",
    "https://acme.github.io/appli/artifacts/application.json",
    "//evil.example/distributions/github.com/acme/appli/application.json",
    "/distributions/github.com/acme/appli\\evil",
  ];
  for (const chemin of invalides) {
    const verdict = resoudreCibleDuRelais(chemin);
    assert.equal(verdict.ok, false, `doit refuser : ${chemin}`);
  }
  assert.equal(
    resoudreCibleDuRelais("/distributions/github.com/acme/appli/application.json?foo=1").raison,
    "caracteres-interdits",
  );
  assert.equal(
    resoudreCibleDuRelais("/distributions/github.com/acme/appli/%61pplication.json").raison,
    "caracteres-interdits",
  );
});

// --- 2. Chargeur côté coquille (`recupererParRelais`) ---------------------------------------------

test("`recupererParRelais` exige un chemin de relais valide, même origine, sans redirection ni type exécutable", async () => {
  const appels = [];
  const ok = await recupererParRelais({
    chemin: "/distributions/github.com/acme/appli/application.json",
    origine: "https://coffre.example",
    recuperer: async (url, options) => {
      appels.push({ url, options });
      return {
        ok: true,
        status: 200,
        type: "basic",
        url: "https://coffre.example/distributions/github.com/acme/appli/application.json",
        headers: new Headers({ "Content-Type": "application/json" }),
      };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(appels.length, 1);
  const { signal, ...options } = appels[0].options;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(options, {
    cache: "no-store",
    credentials: "omit",
    redirect: "manual",
  });

  // Chemin hors relais ou URL absolue : refus SANS aucun appel `fetch`.
  for (const mauvais of [
    "https://acme.github.io/appli/artifacts/application.json",
    "/artifacts/application.json",
    "/distributions/github.com/acme/appli/..%2fsecret",
  ]) {
    const verdict = await recupererParRelais({
      chemin: mauvais,
      origine: "https://coffre.example",
      recuperer: () => assert.fail(`aucun fetch attendu pour ${mauvais}`),
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.raison, "chemin-refuse");
  }

  // Redirection refusée.
  for (const redir of [
    { ok: false, status: 0, type: "opaqueredirect", url: "", headers: new Headers() },
    { ok: false, status: 302, type: "basic", url: "", headers: new Headers() },
  ]) {
    const verdict = await recupererParRelais({
      chemin: "/distributions/github.com/acme/appli/application.json",
      origine: "https://coffre.example",
      recuperer: async () => redir,
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.raison, "redirection");
  }

  // Origine tierce dans `reponse.url` refusée.
  const tierce = await recupererParRelais({
    chemin: "/distributions/github.com/acme/appli/application.json",
    origine: "https://coffre.example",
    recuperer: async () => ({
      ok: true,
      status: 200,
      type: "cors",
      url: "https://evil.example/application.json",
      headers: new Headers({ "Content-Type": "application/json" }),
    }),
  });
  assert.equal(tierce.ok, false);
  assert.equal(tierce.raison, "origine-tierce");

  // Type exécutable refusé.
  for (const type of ["text/html", "application/javascript", "application/wasm", "text/css"]) {
    const exec = await recupererParRelais({
      chemin: "/distributions/github.com/acme/appli/application.json",
      origine: "https://coffre.example",
      recuperer: async () => ({
        ok: true,
        status: 200,
        type: "basic",
        url: "https://coffre.example/distributions/github.com/acme/appli/application.json",
        headers: new Headers({ "Content-Type": type }),
      }),
    });
    assert.equal(exec.ok, false, type);
    assert.equal(exec.raison, "type-executable");
  }
});

test(
  "le délai du relais borne les en-têtes et la lecture du corps",
  { timeout: 1000 },
  async () => {
    const chemin = "/distributions/github.com/acme/appli/application.json";
    for (const attendreLeCorps of [false, true]) {
      let signalRecu;
      const verdict = await recupererParRelais({
        chemin,
        delaiMs: 10,
        tailleMax: 10,
        recuperer: async (_url, { signal }) => {
          signalRecu = signal;
          if (attendreLeCorps) {
            return new Response(
              new ReadableStream({
                start(controleur) {
                  controleur.enqueue(new Uint8Array([1]));
                  signal.addEventListener("abort", () => controleur.error(signal.reason), {
                    once: true,
                  });
                },
              }),
            );
          }
          return new Promise((_resoudre, rejeter) =>
            signal.addEventListener("abort", () => rejeter(signal.reason), { once: true }),
          );
        },
      });
      assert.deepEqual(verdict, { ok: false, raison: "delai-depasse" });
      assert.equal(signalRecu.aborted, true);
    }
  },
);

test("le relais compte les octets du flux même avec un Content-Length sous-déclaré", async () => {
  const chemin = "/distributions/github.com/acme/appli/application.json";
  for (const longueur of [4, 5]) {
    let annule = false;
    const flux = new ReadableStream({
      start(controleur) {
        controleur.enqueue(new Uint8Array([1, 2]));
        controleur.enqueue(new Uint8Array(longueur - 2).fill(3));
        if (longueur === 4) controleur.close();
      },
      cancel() {
        annule = true;
      },
    });
    const verdict = await recupererParRelais({
      chemin,
      tailleMax: 4,
      recuperer: async () => new Response(flux, { headers: { "Content-Length": "2" } }),
    });
    if (longueur === 4) {
      assert.deepEqual(verdict.octets, new Uint8Array([1, 2, 3, 3]));
    } else {
      assert.deepEqual(verdict, { ok: false, raison: "taille-depassee" });
      assert.equal(annule, true);
    }
  }
});

// --- 3. Pages Function (`routeDesDistributions`) et préparation Pages -----------------------------

test("`routeDesDistributions` relaie vers `<owner>.github.io/<repo>/artifacts/` sans cookies, en-têtes client ni redirections", async () => {
  const appels = [];
  const handler = routeDesDistributions({
    recuperer: async (url, init) => {
      appels.push({ url, init });
      return new Response('{"tag":"v1.4.0"}', {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Set-Cookie": "piste=1",
          "Content-Encoding": "gzip",
        },
      });
    },
  });

  const reponse = await handler({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/latest.json", {
      method: "GET",
      headers: {
        Cookie: "secret=1",
        Authorization: "Bearer fuit",
        "X-Custom": "ne-doit-pas-partir",
      },
    }),
  });
  assert.equal(reponse.status, 200);
  assert.equal(await reponse.text(), '{"tag":"v1.4.0"}');
  assert.equal(appels.length, 1);
  assert.equal(appels[0].url, "https://acme.github.io/appli/artifacts/latest.json");
  assert.equal(appels[0].init.redirect, "manual");
  assert.equal(appels[0].init.method, "GET");
  assert.deepEqual([...new Headers(appels[0].init.headers).keys()], []);
  // En-têtes imposés (ADR 0059 § 8) et aucun Set-Cookie ni Content-Encoding relayé.
  assert.equal(reponse.headers.get("Content-Type"), "application/json; charset=utf-8");
  assert.equal(reponse.headers.get("Content-Security-Policy"), "default-src 'none'");
  assert.equal(reponse.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(reponse.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.equal(reponse.headers.get("Cache-Control"), "no-store, no-transform");
  assert.equal(reponse.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(reponse.headers.get("Set-Cookie"), null);
  assert.equal(reponse.headers.get("Content-Encoding"), null);

  // Artefact binaire : `application/octet-stream` imposé.
  const binaire = await handler({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/rootfs.gz"),
  });
  assert.equal(binaire.status, 200);
  assert.equal(binaire.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(
    enTetesDeReponseDuRelais("application/octet-stream")["Content-Security-Policy"],
    "default-src 'none'",
  );
});

test("`routeDesDistributions` refuse méthodes non admises, chemins invalides, redirections amont et erreurs", async () => {
  const handler = routeDesDistributions({
    recuperer: () => assert.fail("aucun appel amont attendu"),
  });

  // Méthode POST refusée 405.
  const post = await handler({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/latest.json", {
      method: "POST",
    }),
  });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("Allow"), "GET, HEAD");

  // Chemins invalides, `%`, query string → 400 sans appel amont.
  for (const url of [
    "https://coffre.example/distributions/github.com/acme/appli/latest.json?x=1",
    "https://coffre.example/distributions/github.com/acme%2Fappli/latest.json",
    "https://coffre.example/distributions/github.com/acme/../latest.json",
    "https://coffre.example/distributions/gitlab.com/acme/appli/latest.json",
  ]) {
    const r = await handler({ request: new Request(url) });
    assert.equal(r.status, 400, url);
    assert.equal(r.headers.get("Content-Security-Policy"), "default-src 'none'");
  }

  // Redirection amont (302 ou opaqueredirect) → 502.
  for (const amont of [
    new Response(null, { status: 302, headers: { Location: "https://evil.example/x" } }),
    { ok: false, status: 0, type: "opaqueredirect", body: null },
  ]) {
    const redirHandler = routeDesDistributions({ recuperer: async () => amont });
    const r = await redirHandler({
      request: new Request(
        "https://coffre.example/distributions/github.com/acme/appli/application.json",
      ),
    });
    assert.equal(r.status, 502);
  }

  // 404 amont → 404 ; 500 amont ou panne réseau → 502 ; HEAD sans corps.
  const notFound = await routeDesDistributions({
    recuperer: async () => new Response("nope", { status: 404 }),
  })({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/latest.json"),
  });
  assert.equal(notFound.status, 404);
  assert.equal(await notFound.text(), "");

  const erreurReseau = await routeDesDistributions({
    recuperer: async () => {
      throw new TypeError("socket");
    },
  })({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/latest.json"),
  });
  assert.equal(erreurReseau.status, 502);

  const head = await routeDesDistributions({
    recuperer: async () => new Response(null, { status: 200 }),
  })({
    request: new Request("https://coffre.example/distributions/github.com/acme/appli/latest.json", {
      method: "HEAD",
    }),
  });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
});

test("`preparer-pages-r2.mjs` émet la Pages Function du relais `/distributions/github.com/*` dans `_routes.json`", async (t) => {
  const racine = await mkdtemp(join(tmpdir(), "vault-pages-dist-"));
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
  const routes = JSON.parse(await readFile(join(sortie, "coquille", "_routes.json"), "utf8"));
  assert.ok(routes.include.includes("/distributions/github.com/*"));
  const fonction = await readFile(
    join(sortie, "functions", "distributions", "[[chemin]].js"),
    "utf8",
  );
  assert.match(fonction, /export const onRequest = routeDesDistributions\(\)/);
});

// --- 4. Garde du Service Worker sur `/distributions/github.com/**` (ADR 0059 § 8) -----------------

test("le Service Worker applique à `/distributions/github.com/**` la même garde qu'à `/artifacts/**`", async () => {
  const cheminValide = "/distributions/github.com/acme/appli/application.json";
  const sw = await installe(
    FICHIERS,
    {},
    {
      [cheminValide]: {
        corps: '{"ok":true}',
        entetes: { "Content-Type": "application/json" },
      },
      "/distributions/github.com/acme/appli/redir.json": {
        statut: 302,
        redirection: "https://evil.example/x",
      },
      "/distributions/github.com/acme/appli/wasm.bin": {
        corps: "\0asm",
        entetes: { "Content-Type": "application/wasm" },
      },
      "/distributions/github.com/acme/appli/page.html": {
        corps: "<p>x</p>",
        entetes: { "Content-Type": "text/html" },
      },
    },
  );
  sw.appels.length = 0;

  // Donnée JSON valide en GET : passe avec `redirect: "manual"`.
  const ok = await sw.requete(cheminValide, { destination: "" });
  assert.equal(ok.reponse.status, 200);
  assert.equal(sw.appels.at(-1).redirect, "manual");

  // Destination exécutable refusée sans réseau.
  sw.appels.length = 0;
  for (const destination of ["script", "worker", "iframe", "style"]) {
    const r = await sw.requete(cheminValide, { destination });
    assert.equal(r.reponse.status, 503, destination);
    assert.equal(r.reponse.headers.get("X-Vault-Refus"), "PASSAGE_DESTINATION_EXECUTABLE");
  }
  assert.deepEqual(sw.appels, []);

  // Chemin encodé refusé sans réseau.
  for (const suspect of [
    "/distributions/github.com/acme%2fappli/application.json",
    "/distributions/github.com/acme/appli/a%2eb",
    "/distributions/github.com/acme/appli/a%00b",
  ]) {
    const r = await sw.requete(suspect, { destination: "" });
    assert.equal(r.reponse.status, 503, suspect);
    assert.equal(r.reponse.headers.get("X-Vault-Refus"), "PASSAGE_CHEMIN_SUSPECT");
  }
  assert.deepEqual(sw.appels, []);

  // Redirection refusée.
  const redir = await sw.requete("/distributions/github.com/acme/appli/redir.json", {
    destination: "",
  });
  assert.equal(redir.reponse.status, 503);
  assert.equal(redir.reponse.headers.get("X-Vault-Refus"), "PASSAGE_REDIRECTION");

  // Types exécutables (wasm, html) refusés.
  for (const cible of [
    "/distributions/github.com/acme/appli/wasm.bin",
    "/distributions/github.com/acme/appli/page.html",
  ]) {
    const r = await sw.requete(cible, { destination: "" });
    assert.equal(r.reponse.status, 503, cible);
    assert.equal(r.reponse.headers.get("X-Vault-Refus"), "PASSAGE_TYPE_EXECUTABLE");
  }

  // Un chemin sous `/distributions/` hors `github.com/` est refusé HORS_LISTE.
  sw.appels.length = 0;
  const hors = await sw.requete("/distributions/gitlab.com/acme/appli/application.json", {
    destination: "",
  });
  assert.equal(hors.reponse.status, 503);
  assert.equal(hors.reponse.headers.get("X-Vault-Refus"), "HORS_LISTE");
  assert.deepEqual(sw.appels, []);
});
