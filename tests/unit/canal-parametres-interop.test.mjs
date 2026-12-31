import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";
import reserves from "../../src/vm/noms-reserves-parametres.mjs";
import { declarationParametresValide } from "../../src/vm/parametres-applicatifs.mjs";

const declarations = [
  { nom: "CLE_LOCALE", mode: "genere" },
  { nom: "JETON", mode: "fourni", libelle: "Jeton du service" },
];
const linuxSeulement = { skip: process.platform !== "linux" && "le guest est Linux" };
const fixture = fileURLToPath(new URL("../guest/fixture_canal_parametres.py", import.meta.url));

const RESERVES_ATTENDUES = {
  noms: [
    "PATH",
    "HOME",
    "SHELL",
    "ENV",
    "BASH_ENV",
    "RUBYOPT",
    "RUBYLIB",
    "GEM_HOME",
    "GEM_PATH",
    "DATABASE_URL",
    "SECRET_KEY_BASE",
    "PORT",
    "PYTHONPATH",
    "PYTHONHOME",
    "RACK_ENV",
    "LOG_LEVEL",
    "TZ",
    "WEB_CONCURRENCY",
    "LANG",
  ],
  prefixes: [
    "VAULT_",
    "LD_",
    "DYLD_",
    "BUNDLE_",
    "PG",
    "RUBY_",
    "RAILS_",
    "GEM_",
    "PYTHON",
    "OPENSSL_",
  ],
  suffixes: ["_DATABASE_URL"],
};

async function ouvrirLeGuest(dossier, options, mode = []) {
  const processus = spawn("python3", ["-B", fixture, dossier, ...mode], {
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
    canal.demarrer();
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

test(
  "les libellés Unicode admis par l'hôte passent dans le canal guest",
  linuxSeulement,
  async (t) => {
    const dossier = dossierDuGuest(t);
    const declarations = [
      { nom: "JETON", mode: "fourni", libelle: "😀a" },
      { nom: "JETON_BIS", mode: "fourni", libelle: "\u0085ab" },
    ];
    assert.equal(declarationParametresValide(declarations), true);
    const valeurs = { JETON: "valeur", JETON_BIS: "autre" };
    await ouvrirLeGuest(dossier, {
      declarations,
      obtenirValeurs: (champs) => {
        assert.deepEqual(champs, declarations);
        return valeurs;
      },
    });
    assert.deepEqual(
      JSON.parse(readFileSync(join(dossier, ".vault-parametres.json"), "utf8")),
      valeurs,
    );
  },
);

test("Node et Python gardent et appliquent les 30 règles de réservation", linuxSeulement, () => {
  const refuses = [
    ...RESERVES_ATTENDUES.noms,
    ...RESERVES_ATTENDUES.prefixes.map((prefixe) => `${prefixe}TEST`),
    ...RESERVES_ATTENDUES.suffixes.map((suffixe) => `APP${suffixe}`),
  ];
  const admis = [
    "APP_PATH",
    "SECRET_KEY_BASE_APP",
    "APP_LD_PRELOAD",
    "APP_DATABASE_URL_BIS",
    "JETON",
  ];
  const noms = [...refuses, ...admis];
  const attendus = [...refuses.map(() => false), ...admis.map(() => true)];
  const hote = noms.map((nom) => declarationParametresValide([{ nom, mode: "genere" }]));
  const resultat = spawnSync("python3", ["-B", fixture, "--noms-admis"], {
    input: JSON.stringify(noms),
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(resultat.status, 0, resultat.stderr || resultat.error?.message);
  const guest = JSON.parse(resultat.stdout);
  assert.deepStrictEqual(hote, attendus, "validation Node");
  assert.deepStrictEqual(guest.verdicts, attendus, "validation Python");
  // Les préfixes GEM_ et PYTHON recouvrent quatre noms exacts.
  assert.deepStrictEqual(reserves, RESERVES_ATTENDUES);
  assert.deepStrictEqual(guest.reserves, {
    ...RESERVES_ATTENDUES,
    noms: [...RESERVES_ATTENDUES.noms].sort(),
  });
});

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

test(
  "le terminal brut transporte cinq entrées de 4 Kio et conserve le PEM",
  linuxSeulement,
  async (t) => {
    const dossier = dossierDuGuest(t);
    const pem = "-----BEGIN CERTIFICATE-----\ncontenu\n-----END CERTIFICATE-----\n";
    const valeurs = { PEM: pem };
    for (let index = 0; index < 5; index++) valeurs["JETON_" + index] = "\t".repeat(4096);
    const declarations = Object.keys(valeurs).map((nom, index) => ({
      nom,
      mode: "fourni",
      libelle: "Valeur " + index,
    }));
    await ouvrirLeGuest(dossier, { declarations, obtenirValeurs: () => valeurs }, ["--tty"]);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dossier, ".vault-parametres.json"), "utf8")),
      valeurs,
    );
  },
);
