// DIAGNOSTIC #524 : coquille + deux serveurs, sans VM. Usage : node sonde.mjs <depot> <hoteEcouteApp> [executable]
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { lookup } from "node:dns/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const [depot, executable, port = "4293", mode = "direct"] = process.argv.slice(2);
process.chdir(depot);
const { chromium } = createRequire(join(depot, "package.json"))("@playwright/test");
const { CHROMIUM_COMPLET } = await import(pathToFileURL(join(depot, "playwright.e2e.config.mjs")).href);
const PS = Number(port), PA = PS + 1;
const { creerLien, creerRelais } = await import(pathToFileURL(join(depot, "tools/mesurer-premier-demarrage.mjs")).href);
const ecart = mode === "direct" ? 0 : 100;
// « corrige » : le SEUL écart avec « relais » est l'adresse de l'amont, écrite au lieu d'être résolue.
const amont = (h) => (mode === "corrige" ? "127.0.0.1" : h);
const srv = [
  ["--role","shell","--host","127.0.0.1","--port",PS + ecart,"--alias",`127.0.0.1:${PS}`,"--app-origin",`http://localhost:${PA}`],
  ["--role","app","--host",amont("localhost"),"--port",PA + ecart,"--alias",`localhost:${PA}`],
].map((a) => spawn(process.execPath, ["tools/serve.mjs", ...a.map(String)], { stdio: ["ignore","inherit","inherit"] }));
const lien = creerLien(100_000_000);
const relais = ecart ? [["127.0.0.1", PS], ["localhost", PA]].map(([h, p]) => creerRelais({ amont: `http://${amont(h)}:${p + ecart}`, lien }).listen(p, h)) : [];
const dit = (t, o) => console.log(t, JSON.stringify(o));
try {
  dit("resolution", await lookup("localhost", { all: true }));
  await new Promise((r) => setTimeout(r, 1500));
  for (const h of ["127.0.0.1", "[::1]"]) {
    const r = await fetch(`http://${h}:${PA}/document-applicatif.html`).then((x) => x.status, (e) => e.cause?.code ?? e.message);
    dit(`ecoute app ${h}`, r);
  }
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "d524-")), {
    ...CHROMIUM_COMPLET.launchOptions,
    ...(executable ? { executablePath: executable } : { channel: CHROMIUM_COMPLET.channel }),
  });
  dit("version", ctx.browser()?.version() ?? null);
  const page = ctx.pages()[0];
  const cdp = await ctx.newCDPSession(page);
  dit("version cdp", await cdp.send("Browser.getVersion"));
  await cdp.send("Network.enable"); await cdp.send("Audits.enable");
  cdp.on("Network.loadingFailed", (e) => dit("loadingFailed", e));
  cdp.on("Audits.issueAdded", (e) => dit("issue", e));
  const nav = await ctx.browser()?.newBrowserCDPSession().catch(() => null);
  if (nav) { nav.on("Target.targetCrashed", (e) => dit("targetCrashed", e)); await nav.send("Target.setDiscoverTargets", { discover: true }); }
  page.on("crash", () => dit("crash", "page"));
  page.on("requestfailed", (r) => dit("requestfailed", [r.url(), r.failure()]));
  page.on("console", (m) => dit("console", [m.type(), m.text()]));
  page.on("response", async (r) => { if (r.request().resourceType() === "document") dit("document", [r.url(), r.status(), await r.serverAddr().catch(() => null), r.headers()]); });
  await page.goto(`http://127.0.0.1:${PS}/index.html`, { waitUntil: "load" });
  await page.waitForTimeout(6000);
  dit("iframe", await page.evaluate(() => [...document.querySelectorAll("iframe")].map((f) => f.outerHTML)));
  for (const f of page.frames()) dit("cadre", [f.name(), f.url(), await f.evaluate(async () => ({ href: location.href, titre: document.title, sw: navigator.serviceWorker ? { ctrl: navigator.serviceWorker.controller?.scriptURL ?? null, regs: (await navigator.serviceWorker.getRegistrations()).map((r) => [r.scope, r.active?.state]) } : "absent", texte: document.body?.innerText.slice(0, 120) })).catch((e) => e.message)]);
  await ctx.close();
} finally { for (const r of relais) { r.closeAllConnections(); r.close(); } for (const s of srv) s.kill(); }
