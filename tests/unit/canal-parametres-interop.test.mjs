import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON", mode: "fourni", libelle: "Jeton du service" },
];
const linuxSeulement = { skip: process.platform !== "linux" && "le guest est Linux" };

async function ouvrirLeGuest(dossier, options, mode = []) {
  const fichier = fileURLToPath(new URL("../guest/fixture_canal_parametres.py", import.meta.url));
  const processus = spawn("python3", ["-B", fichier, dossier, ...mode], {
    env: { PATH: process.env.PATH },
  });
  let visible = "";
  let erreurs = "";
  const canal = creerCanalParametres({
    ...options,
    envoyer: (trame) => processus.stdin.write(trame),
    delaiMs: 10_000,
  });
  const termine = new Promise((resolve, reject) => {
    processus.once("error", reject);
    processus.once("close", resolve);
  });
  processus.stdout.setEncoding("utf8");
  processus.stderr.setEncoding("utf8");
  processus.stdout.on("data", (fragment) => {
    visible += canal.filtrer(fragment);
  });
  processus.stderr.on("data", (fragment) => {
    erreurs += fragment;
  });
  processus.stdin.on("error", canal.annuler);
  try {
    const [, code] = await Promise.all([canal.resultat, termine]);
    assert.equal(code, 0);
    assert.equal(visible, "");
    assert.equal(erreurs, "");
  } finally {
    canal.annuler();
    processus.kill();
    await termine.catch(() => {});
  }
}

function dossierDuGuest(t) {
  const dossier = mkdtempSync(join(tmpdir(), "parametres-guest-"));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return dossier;
}

test(
  "l'hôte et le guest échangent les valeurs manquantes sans les relayer",
  linuxSeulement,
  async (t) => {
    const dossier = dossierDuGuest(t);
    const questions = [];
    await ouvrirLeGuest(dossier, {
      declarations,
      obtenirValeurs: (champs) => {
        questions.push(champs);
        return { JETON: "secret-externe" };
      },
      tirer: () => "a".repeat(64),
    });
    assert.deepEqual(questions, [[declarations[1]]]);
    assert.deepEqual(JSON.parse(readFileSync(join(dossier, ".vault-parametres.json"), "utf8")), {
      CLE_LOCALE: "a".repeat(64),
      JETON: "secret-externe",
    });
  },
);

test(
  "le processus du guest reçoit le même UPKEEP_PASSWORD à chaque démarrage sans saisie",
  linuxSeulement,
  async (t) => {
    const dossier = dossierDuGuest(t);
    const fichier = join(dossier, ".vault-parametres.json");
    writeFileSync(fichier, JSON.stringify({ SECRET_RETIRE: "ancien" }), { mode: 0o600 });
    const options = {
      declarations: [{ nom: "UPKEEP_PASSWORD", mode: "genere" }],
      obtenirValeurs: () => assert.fail("dialogue inattendu"),
    };
    await ouvrirLeGuest(dossier, options, ["--upkeep"]);
    const premier = JSON.parse(readFileSync(fichier, "utf8"));
    assert.match(premier.UPKEEP_PASSWORD, /^[0-9a-f]{64}$/);
    await ouvrirLeGuest(
      dossier,
      { ...options, tirer: () => assert.fail("second tirage inattendu") },
      ["--upkeep"],
    );
    assert.deepEqual(JSON.parse(readFileSync(fichier, "utf8")), premier);
  },
);
