import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  choisirPublication,
  empreinteDesEntrees,
  reprendreImage,
} from "../../tools/reemployer-image-publiee.mjs";
import { CONTRAT_INVENTAIRE, empreinteDeRacine, relever } from "../../tools/publier-inventaire.mjs";

const origine = "https://vault.example";
const commitPublie = "1".repeat(40);
const racinePubliee = "2".repeat(64);
const enLigne = {
  contrat: CONTRAT_INVENTAIRE,
  origine,
  complet: true,
  commit: { empreinte: commitPublie },
  empreinteDeRacine: racinePubliee,
};

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), "vault-reemploi-test-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

test("l’empreinte reste identique pour la coquille et change pour les entrées de fabrication", async (t) => {
  const dossier = await dossierTemporaire(t);
  const git = (...args) => execFileSync("git", args, { cwd: dossier, encoding: "utf8" }).trim();
  git("init", "-q");
  const stocker = (chemin, texte) => writeFile(join(dossier, chemin), texte);
  const enregistrer = () => {
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "test");
    return empreinteDesEntrees(dossier, git("rev-parse", "HEAD"));
  };
  await stocker("index.html", "ancienne coquille");
  const initiale = enregistrer();
  await stocker("index.html", "nouvelle coquille");
  assert.equal(enregistrer(), initiale);

  const entrees = [
    ["apps/reference", "Gemfile.lock"],
    ["tools/build-reference-image", "guest.Dockerfile"],
    ["tools/instantane-distribue", "fabriquer-l-instantane.mjs"],
    ["vendor/v86", "MANIFEST.json"],
  ];
  let precedente = initiale;
  for (const [repertoire, nom] of entrees) {
    await mkdir(join(dossier, repertoire), { recursive: true });
    const chemin = join(repertoire, nom);
    await stocker(chemin, "ancienne entrée");
    const ajoutee = enregistrer();
    assert.notEqual(ajoutee, precedente, chemin);
    await stocker(chemin, "nouvelle entrée");
    precedente = enregistrer();
    assert.notEqual(precedente, ajoutee, chemin);
  }
});

test("le réemploi exige la publication en ligne, ses entrées égales et son envoi réussi", async () => {
  const inventaires = new Map([
    [3, enLigne],
    [2, { ...enLigne, empreinteDeRacine: "3".repeat(64) }],
    [1, enLigne],
  ]);
  const options = {
    enLigne,
    origine,
    empreinteCourante: "même",
    empreinteDuCommit: () => "même",
    executions: () => [
      { id: 3, envoye: false },
      { id: 2, envoye: true },
      { id: 1, envoye: true },
    ],
    inventaireDuRun: async (id) => inventaires.get(id),
  };
  assert.equal(await choisirPublication(options), 1);
  assert.equal(await choisirPublication({ ...options, empreinteCourante: "autre" }), null);
  assert.equal(await choisirPublication({ ...options, origine: "https://ailleurs.example" }), null);
  assert.equal(await choisirPublication({ ...options, inventaireDuRun: async () => null }), null);
});

test("un descripteur modifié ne passe pas même avec l’inventaire embarqué réécrit", async (t) => {
  const dossier = await dossierTemporaire(t);
  await mkdir(join(dossier, "artifacts"));
  const descripteur = join(dossier, "artifacts/application.json");
  await writeFile(descripteur, '{"version":1}');
  const inventaire = async () => {
    const fichiers = await relever(dossier);
    return { ...enLigne, fichiers, empreinteDeRacine: empreinteDeRacine(fichiers) };
  };
  const horsBande = await inventaire();
  await writeFile(descripteur, '{"version":2}');
  await writeFile(join(dossier, "inventaire.json"), JSON.stringify(await inventaire()));
  await assert.rejects(reprendreImage(dossier, horsBande, join(dossier, "reprise")), /inventaire/i);
});

test("une archive de publication vérifiée mais sans instantané déclenche la fabrication", async (t) => {
  const dossier = await dossierTemporaire(t);
  await mkdir(join(dossier, "artifacts"));
  await writeFile(join(dossier, "artifacts/application.json"), '{"version":1}');
  const fichiers = await relever(dossier);
  const inventaire = { ...enLigne, fichiers, empreinteDeRacine: empreinteDeRacine(fichiers) };
  await writeFile(join(dossier, "inventaire.json"), JSON.stringify(inventaire));
  assert.equal(await reprendreImage(dossier, inventaire, join(dossier, "reprise")), null);
});
