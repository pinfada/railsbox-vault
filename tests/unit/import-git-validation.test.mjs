import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";

test("une adresse locale est refusée avant de lancer une fabrication", async () => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [donnees] = await Promise.race([
      once(serveur.stdout, "data"),
      once(serveur, "exit").then(() => {
        throw new Error("Service de fabrication absent");
      }),
    ]);
    const origine = donnees.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(origine);
    const { jeton } = await (await fetch(`${origine}/session`)).json();
    const reponse = await fetch(`${origine}/fabriquer`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Vault-Session": jeton, Origin: origine },
      body: JSON.stringify({ url: "file:///tmp/app" }),
    });
    assert.equal(reponse.status, 400);
    assert.match((await reponse.json()).erreur, /HTTPS ou SSH/);
  } finally {
    if (serveur.exitCode === null) {
      serveur.kill();
      await once(serveur, "exit");
    }
  }
});
