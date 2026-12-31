import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { expect, test } from "@playwright/test";
import { adresseDe } from "../../src/v86-adresses.mjs";
import { Origine, fabriquerGeneration, portDe } from "./support-reserve.mjs";

// Le relais ajoute un validateur au serveur du banc, qui ne produit pas de 304 lui-même.
test("effet du cache HTTP entre deux visites et Cache Storage", async ({
  browser,
  browserName,
}) => {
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
  await origine.demarrer();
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
  await new Promise((ok) => relais.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${relais.address().port}`;
  const profil = await mkdtemp(join(tmpdir(), "vault-cache-"));
  const contexte = await browser
    .browserType()
    .launchPersistentContext(profil, { serviceWorkers: "block" });
  const chemins = ["/main.mjs", adresseV86, "/application.txt"];
  try {
    async function visite() {
      const page = await contexte.newPage();
      await page.goto(`${url}/sonde.html`);
      const statuts = await page.evaluate(
        async (cs) => Promise.all(cs.map(async (c) => (await fetch(c)).status)),
        chemins,
      );
      expect(statuts).toEqual([200, 200, 200]);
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
      await Promise.all(cs.map((c) => fetch(c, { cache: "reload" })));
      return { corps: await relue.text(), politique: relue.headers.get("cache-control") };
    }, chemins);
    expect(stockage).toEqual({ corps: "application", politique: "no-store" });
    for (const chemin of chemins) {
      const nombre = journal.filter((r) => r.chemin === chemin).length;
      expect(nombre).toBe(chemin === chemins[2] ? 2 : 1);
    }
    console.log(
      JSON.stringify({
        moteur: browserName,
        stockage,
        temoin: journal.filter((r) => chemins.includes(r.chemin)),
      }),
    );
  } finally {
    await contexte.close();
    await rm(profil, { recursive: true, force: true });
    await new Promise((ok) => relais.close(ok));
    await origine.arreter();
  }
});
