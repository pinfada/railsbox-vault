// Épreuves de l'arrêt du serveur de publication (`tools/publier-servir.mjs`, #529) :
// 1. `arreter()` attend une ouverture en vol avant de se résoudre, prouvé par `process.once("beforeExit")`
//    sans attente fixe (ni `setTimeout`, ni `setImmediate`) dans un processus Node isolé.
// 2. Un fichier supprimé après `stat` et avant son ouverture provoque un échec non rattrapé, hors arrêt
//    comme pendant l'arrêt (même si l'appelant ignore le rejet de `arreter()`).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function portLibre() {
  return new Promise((resoudre, rejeter) => {
    const sonde = createServer();
    sonde.once("error", rejeter);
    sonde.listen(0, "127.0.0.1", () => {
      const { port } = sonde.address();
      sonde.close(() => resoudre(port));
    });
  });
}

function creerArbreMinimal() {
  const dossier = mkdtempSync(join(tmpdir(), "publier-servir-arret-"));
  writeFileSync(join(dossier, "_headers"), "/*\n  Cache-Control: no-store\n", "utf8");
  writeFileSync(join(dossier, "origines-de-la-coquille.mjs"), "export const ok = true;\n", "utf8");
  return dossier;
}

test("arreter() attend la fin d'une ouverture retenue avant de se résoudre, prouvé par beforeExit (#529)", async () => {
  const dossier = creerArbreMinimal();
  const port = await portLibre();
  const script = `
    import { rmSync } from "node:fs";
    import { open } from "node:fs/promises";
    import { get } from "node:http";
    import { join } from "node:path";
    import { demarrer } from "./tools/publier-servir.mjs";

    const dossier = process.env.DOSSIER_EPREUVE;
    const port = Number(process.env.PORT_EPREUVE);
    const fichier = join(dossier, "origines-de-la-coquille.mjs");
    const evenements = [];
    let signalerOuverture;
    const ouvertureEnVol = new Promise((resoudre) => {
      signalerOuverture = resoudre;
    });
    let relacherBarriere;
    const barriere = new Promise((resoudre) => {
      relacherBarriere = resoudre;
    });

    const serveur = await demarrer({
      arbre: dossier,
      host: "127.0.0.1",
      port,
      retires: [],
      ouvrir: async (chemin) => {
        if (chemin === fichier) {
          evenements.push("ouverture-retenue");
          signalerOuverture();
          await barriere;
          evenements.push("ouverture-liberee");
        }
        return open(chemin);
      },
    });

    const requete = get({ host: "127.0.0.1", port, path: "/origines-de-la-coquille.mjs", agent: false });
    requete.on("error", () => {});

    await ouvertureEnVol;
    const arret = serveur.arreter().then(() => {
      evenements.push("arret-termine");
    });

    let beforeExitVu = false;
    let arretConfirme = false;
    process.once("beforeExit", () => {
      beforeExitVu = true;
      if (JSON.stringify(evenements) !== JSON.stringify(["ouverture-retenue"])) {
        process.stderr.write("arret-premature:" + JSON.stringify(evenements) + "\\n");
        process.exit(1);
      }
      relacherBarriere();
      arret.then(() => {
        rmSync(dossier, { recursive: true, force: true });
        if (
          JSON.stringify(evenements) !==
          JSON.stringify(["ouverture-retenue", "ouverture-liberee", "arret-termine"])
        ) {
          process.stderr.write("ordre-inattendu:" + JSON.stringify(evenements) + "\\n");
          process.exit(1);
        }
        arretConfirme = true;
        process.stdout.write("OK\\n");
      });
    });

    process.on("exit", (code) => {
      if (code === 0 && (!beforeExitVu || !arretConfirme)) {
        process.stderr.write(
          "sortie-incomplete:beforeExitVu=" + beforeExitVu + ",arretConfirme=" + arretConfirme + "\\n",
        );
        process.exitCode = 1;
      }
    });
  `;
  try {
    const resultat = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: RACINE,
      encoding: "utf8",
      env: { ...process.env, DOSSIER_EPREUVE: dossier, PORT_EPREUVE: String(port) },
      timeout: 15_000,
    });
    assert.equal(resultat.status, 0, `sortie=${resultat.status} stderr=${resultat.stderr}`);
    assert.equal(resultat.stdout.trim(), "OK");
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
});

test("un fichier supprimé après stat et avant ouverture fait échouer le processus, hors arrêt, pendant l'arrêt et après départ du client (#529)", async () => {
  const marqueurArret = "arret-demande-pendant-ouverture";
  const marqueurClient = "client-parti-constate";
  const script = `
    import { subscribe } from "node:diagnostics_channel";
    import { rmSync, writeSync } from "node:fs";
    import { open } from "node:fs/promises";
    import { get } from "node:http";
    import { join } from "node:path";
    import { demarrer } from "./tools/publier-servir.mjs";

    const dossier = process.env.DOSSIER_EPREUVE;
    const port = Number(process.env.PORT_EPREUVE);
    const mode = process.env.MODE_EPREUVE;
    const fichier = join(dossier, "origines-de-la-coquille.mjs");
    let serveur = null;
    let signalerOuvertureRetenue;
    const ouvertureRetenue = new Promise((resoudre) => {
      signalerOuvertureRetenue = resoudre;
    });
    let relacherApresDepartClient;
    const clientParti = new Promise((resoudre) => {
      relacherApresDepartClient = resoudre;
    });

    if (mode === "client-parti") {
      subscribe("http.server.request.start", ({ response }) => {
        response.once("close", () => {
          if (!response.destroyed) {
            writeSync(2, "reponse-non-detruite\\n");
            process.exit(2);
          }
          writeSync(2, "${marqueurClient}\\n");
          relacherApresDepartClient();
        });
      });
    }

    serveur = await demarrer({
      arbre: dossier,
      host: "127.0.0.1",
      port,
      retires: [],
      ouvrir: async (chemin) => {
        if (chemin !== fichier) return open(chemin);
        rmSync(fichier, { force: true });
        if (mode === "client-parti") {
          signalerOuvertureRetenue();
          await clientParti;
          const ouverture = open(chemin);
          ouverture.catch(() => {}).finally(() => {
            setImmediate(() => serveur.arreter().catch(() => {}));
          });
          return ouverture;
        }
        const ouverture = open(chemin);
        if (mode === "pendant-arret") {
          if (serveur === null) {
            writeSync(2, "serveur-non-affecte\\n");
            process.exit(2);
          }
          const arret = serveur.arreter();
          arret.catch(() => {});
          writeSync(2, "${marqueurArret}\\n");
        }
        return ouverture;
      },
    });

    const req = get({ host: "127.0.0.1", port, path: "/origines-de-la-coquille.mjs", agent: false });
    req.on("error", () => {});
    if (mode === "client-parti") {
      await ouvertureRetenue;
      req.destroy();
    } else {
      await new Promise((resoudre) => req.on("close", resoudre));
      await serveur.arreter().catch(() => {});
    }
  `;
  for (const mode of ["hors-arret", "pendant-arret", "client-parti"]) {
    const dossier = creerArbreMinimal();
    const port = await portLibre();
    try {
      const resultat = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: RACINE,
        encoding: "utf8",
        env: {
          ...process.env,
          DOSSIER_EPREUVE: dossier,
          PORT_EPREUVE: String(port),
          MODE_EPREUVE: mode,
        },
        timeout: 15_000,
      });
      const indexArret = resultat.stderr.indexOf(marqueurArret);
      const indexClient = resultat.stderr.indexOf(marqueurClient);
      const indexEnoent = resultat.stderr.search(/ENOENT.*origines-de-la-coquille\.mjs/);
      assert.notEqual(resultat.status, 0, `mode=${mode} aurait dû échouer`);
      assert.notEqual(indexEnoent, -1, `mode=${mode} stderr=${resultat.stderr}`);
      if (mode === "pendant-arret") {
        assert.notEqual(indexArret, -1, `marqueur arret absent stderr=${resultat.stderr}`);
        assert.ok(
          indexArret < indexEnoent,
          `marqueur arret apres ENOENT stderr=${resultat.stderr}`,
        );
        assert.equal(indexClient, -1, `marqueur client inattendu stderr=${resultat.stderr}`);
      } else if (mode === "client-parti") {
        assert.notEqual(indexClient, -1, `marqueur client absent stderr=${resultat.stderr}`);
        assert.ok(
          indexClient < indexEnoent,
          `marqueur client apres ENOENT stderr=${resultat.stderr}`,
        );
        assert.equal(indexArret, -1, `marqueur arret inattendu stderr=${resultat.stderr}`);
      } else {
        assert.equal(indexArret, -1, `marqueur arret inattendu stderr=${resultat.stderr}`);
        assert.equal(indexClient, -1, `marqueur client inattendu stderr=${resultat.stderr}`);
      }
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  }
});
