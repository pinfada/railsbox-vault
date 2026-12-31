import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { chromium, firefox, webkit, expect, test } from "@playwright/test";
import { adresseDe } from "../../src/v86-adresses.mjs";
import { Origine, fabriquerGeneration, portDe } from "./support-reserve.mjs";

// Le relais ajoute un validateur au serveur du banc, qui ne produit pas de 304 lui-même.
test("effet du cache HTTP entre deux visites et Cache Storage", async ({ browserName }) => {
  const origine = new Origine({ port: portDe(browserName, 9) });
  origine.publier(fabriquerGeneration());
  origine.regler("/sonde.html", { corps: "<!doctype html><title>sonde</title>" });
  origine.regler("/application.txt", {
    corps: "application",
    entetes: { "Cache-Control": "no-store" },
  });
  const corpsV86 = "v86 temoin";
  const adresseV86 = adresseDe("sonde.wasm", createHash("sha256").update(corpsV86).digest("hex"));
  origine.regler(adresseV86, { corps: corpsV86 });
  const journal = [];
  const relais = createServer((req, res) => {
    const amont = request(
      `${origine.origine}${req.url}`,
      { headers: { host: new URL(origine.origine).host } },
      (r) => {
        const entetes = { ...r.headers, etag: '"sonde-v1"' };
        const statut =
          req.headers["if-none-match"] === '"sonde-v1"' && r.statusCode === 200
            ? 304
            : r.statusCode;
        journal.push({ chemin: req.url, statut, condition: req.headers["if-none-match"] ?? null });
        if (statut === 304) {
          delete entetes["content-length"];
          res.writeHead(statut, entetes).end();
          r.resume();
        } else {
          res.writeHead(statut, entetes);
          r.pipe(res);
        }
      },
    );
    amont.on("error", () => res.writeHead(502).end());
    amont.end();
  });
  let profil;
  let contexte;
  try {
    await origine.demarrer();
    await new Promise((ok, ko) => {
      relais.once("error", ko);
      relais.listen(0, "127.0.0.1", ok);
    });
    const url = `http://127.0.0.1:${relais.address().port}`;
    profil = await mkdtemp(join(tmpdir(), "vault-cache-"));
    contexte = await { chromium, firefox, webkit }[browserName].launchPersistentContext(profil, {
      serviceWorkers: "block",
    });
    const chemins = ["/main.mjs", adresseV86, "/application.txt"];
    async function visite() {
      const page = await contexte.newPage();
      await page.goto(`${url}/sonde.html`);
      const statuts = await page.evaluate(
        async (cs) =>
          Promise.all(
            cs.map(async (c) => {
              const r = await fetch(c);
              return { statut: r.status, corps: c === cs[1] ? await r.text() : null };
            }),
          ),
        chemins,
      );
      expect(statuts).toEqual([
        { statut: 200, corps: null },
        { statut: 200, corps: corpsV86 },
        { statut: 200, corps: null },
      ]);
      await page.close();
    }
    await visite();
    const premiere = journal.filter((r) => chemins.includes(r.chemin));
    expect(premiere.map((r) => r.statut).sort()).toEqual([200, 200, 200]);
    await new Promise((ok) => setTimeout(ok, 1_000));
    journal.length = 0;
    await visite();
    const seconde = journal.filter((r) => chemins.includes(r.chemin));
    console.log(JSON.stringify({ moteur: browserName, premiere, seconde }));
    expect(seconde).toContainEqual({ chemin: chemins[0], statut: 304, condition: '"sonde-v1"' });
    expect(seconde.filter((r) => r.chemin === chemins[1])).toEqual([]);
    expect(seconde).toContainEqual({ chemin: chemins[2], statut: 200, condition: null });
    const page = await contexte.newPage();
    await page.goto(`${url}/sonde.html`);
    journal.length = 0;
    const stockage = await page.evaluate(async (cs) => {
      const reponse = await fetch(cs[2]);
      const cache = await caches.open("sonde-125");
      await cache.put(cs[2], reponse);
      const relue = await cache.match(cs[2]);
      await caches.delete("sonde-125");
      const statuts = await Promise.all(
        cs.map(async (c) => (await fetch(c, { cache: "reload" })).status),
      );
      return { corps: await relue.text(), politique: relue.headers.get("cache-control"), statuts };
    }, chemins);
    expect(stockage).toEqual({
      corps: "application",
      politique: "no-store",
      statuts: [200, 200, 200],
    });
    for (const chemin of chemins) {
      const nombre = journal.filter((r) => r.chemin === chemin).length;
      expect(nombre).toBe(chemin === chemins[2] ? 2 : 1);
      expect(journal.filter((r) => r.chemin === chemin)).toEqual(
        Array(nombre).fill({ chemin, statut: 200, condition: null }),
      );
    }
    console.log(
      JSON.stringify({
        moteur: browserName,
        stockage,
        temoin: journal.filter((r) => chemins.includes(r.chemin)),
      }),
    );
  } finally {
    try {
      await contexte?.close();
    } finally {
      try {
        if (profil) await rm(profil, { recursive: true, force: true });
      } finally {
        try {
          relais.closeAllConnections();
          if (relais.listening)
            await new Promise((ok, ko) => relais.close((erreur) => (erreur ? ko(erreur) : ok())));
        } finally {
          await origine.arreter();
        }
      }
    }
  }
});
