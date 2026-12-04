import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON", mode: "fourni", libelle: "Jeton du service" },
];

test(
  "l'hôte et le guest échangent les valeurs manquantes sans les relayer",
  {
    skip: process.platform !== "linux" && "le guest est Linux",
  },
  async () => {
    const dossier = mkdtempSync(join(tmpdir(), "parametres-guest-"));
    const fichier = fileURLToPath(new URL("../guest/fixture_canal_parametres.py", import.meta.url));
    const processus = spawn("python3", [fichier, dossier], {
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    });
    let visible = "";
    let erreurs = "";
    const questions = [];
    const canal = creerCanalParametres({
      declarations,
      envoyer: (trame) => processus.stdin.write(trame),
      obtenirValeurs: (champs) => {
        questions.push(champs);
        return { JETON: "secret-externe" };
      },
      tirer: () => "a".repeat(64),
    });
    const termine = new Promise((resolve, reject) => {
      processus.once("error", reject);
      processus.once("exit", resolve);
    });
    processus.stdout.setEncoding("utf8");
    processus.stderr.setEncoding("utf8");
    processus.stdout.on("data", (fragment) => {
      visible += canal.filtrer(fragment);
    });
    processus.stderr.on("data", (fragment) => {
      erreurs += fragment;
    });
    try {
      await canal.resultat;
      assert.equal(await termine, 0);
      assert.equal(visible, "");
      assert.equal(erreurs, "");
      assert.deepEqual(questions, [[declarations[1]]]);
      assert.deepEqual(JSON.parse(readFileSync(join(dossier, ".vault-parametres.json"), "utf8")), {
        CLE_LOCALE: "a".repeat(64),
        JETON: "secret-externe",
      });
    } finally {
      canal.annuler();
      processus.kill();
      rmSync(dossier, { recursive: true, force: true });
    }
  },
);
