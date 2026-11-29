import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { creerSuiviDeFabrication } from "../../tools/paquet/suivi-de-fabrication.mjs";

test("le lanceur Windows explique que Node manque", { skip: process.platform !== "win32" }, () => {
  const dossier = mkdtempSync(join(tmpdir(), "vault-test-sans-node-"));
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([nom]) => nom.toUpperCase() !== "PATH"),
    );
    env.PATH = dossier;
    const resultat = spawnSync(
      process.env.ComSpec,
      ["/d", "/c", resolve("Fabriquer-un-paquet.cmd")],
      {
        env,
        input: "\n",
        encoding: "utf8",
        timeout: 5000,
        windowsHide: true,
      },
    );
    assert.equal(resultat.status, 1, resultat.stderr);
    assert.match(resultat.stdout, /Node\.js est introuvable/);
  } finally {
    rmdirSync(dossier);
  }
});

test("les avertissements restent visibles après un long journal Docker", () => {
  const collecteur = creerSuiviDeFabrication();
  collecteur.ajouter("Atten", true);
  collecteur.ajouter("tion : VARIABLE_PASSWORD à vérifier\n", true);
  collecteur.ajouter("x".repeat(120000));
  collecteur.terminer();
  assert.equal(collecteur.suivi.journal.length, 100000);
  assert.deepEqual(collecteur.suivi.avertissements, ["Attention : VARIABLE_PASSWORD à vérifier"]);
});

test("le motif du blocage reste accessible après un long journal et plusieurs fragments", () => {
  const collecteur = creerSuiviDeFabrication();
  collecteur.ajouter("bruit\n".repeat(30000));
  collecteur.ajouter("Impossible de fabriquer le pa");
  collecteur.ajouter("quet : Base non prise en charge.\nVérifiez la configuration.\n");
  collecteur.terminer();
  assert.equal(collecteur.suivi.erreur, "Base non prise en charge.\nVérifiez la configuration.");
});

test("l'interface refuse les requêtes étrangères et explique une URL invalide", async () => {
  const serveur = spawn(process.execPath, ["tools/paquet/interface-locale.mjs"], {
    env: { ...process.env, VAULT_INTERFACE_SANS_NAVIGATEUR: "1" },
  });
  try {
    const [donnees] = await once(serveur.stdout, "data");
    const origine = donnees.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(origine);
    const { jeton } = await (await fetch(`${origine}/session`)).json();
    const headers = { "Content-Type": "application/json", "X-Vault-Session": jeton };
    const appel = {
      method: "POST",
      headers: { ...headers, Origin: "https://attaquant.example" },
      body: JSON.stringify({ url: "https://example.com/app" }),
    };
    assert.equal((await fetch(`${origine}/fabriquer`, appel)).status, 403);
    const reponse = await fetch(`${origine}/fabriquer`, {
      ...appel,
      headers: { ...headers, Origin: origine },
      body: JSON.stringify({ url: "file:///tmp/app" }),
    });
    assert.equal(reponse.status, 202);
    let etat;
    for (let essai = 0; essai < 100; essai += 1) {
      etat = await (await fetch(`${origine}/etat`, { headers })).json();
      if (etat.etat !== "en cours") break;
      await new Promise((resoudre) => setTimeout(resoudre, 50));
    }
    assert.equal(etat.etat, "échec");
    assert.match(etat.journal, /HTTPS ou SSH/);
    assert.match(etat.erreur, /HTTPS ou SSH/);
    if (process.env.VAULT_PAQUET_SORTIE) {
      assert.equal(etat.sortie, resolve(process.env.VAULT_PAQUET_SORTIE));
    } else {
      assert.equal(dirname(etat.sortie), resolve("artifacts/paquets"));
    }
  } finally {
    serveur.kill();
    await once(serveur, "exit");
  }
});
