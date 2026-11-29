// Confronte les codecs du Worker et du guest dans un conteneur sans accès réseau.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { construireAncreMigrations, trameAncreMigrations } from "../../src/vm/ancre-migrations.mjs";
import { creerCanalAncreMigrations } from "../../src/vm/canal-ancre-migrations.mjs";

const image = process.argv[2];
if (image !== "railsbox-vault-reference-rootfs:local")
  throw new Error("L'image locale du système de référence est requise.");
const programme = readFileSync(
  new URL("../build-reference-image/guest/ancre-migrations.py", import.meta.url),
  "utf8",
);
const decoder = (trame) =>
  spawnSync(
    "docker",
    ["run", "--rm", "--network", "none", "-i", "--entrypoint", "python3", image, "-c", programme],
    { input: trame, encoding: "utf8", timeout: 30000 },
  );
const app = (cache, lettre) => ({
  id: "app",
  schema: "5",
  schemas: { primary: "5", cache },
  empreinteInventaire: lettre.repeat(64),
});
const ancre = construireAncreMigrations({
  manifeste: { app: app("1", "a") },
  application: app("2", "b"),
  miseAJour: true,
});
const resultat = decoder(trameAncreMigrations(ancre));
assert.equal(resultat.status, 0, resultat.stderr);
assert.deepEqual(JSON.parse(resultat.stdout), ancre);
const recepteur = `import json, os, sys, tempfile
portee = {"__name__": "banc"}
exec(${JSON.stringify(programme)}, portee)
with tempfile.TemporaryDirectory() as dossier:
    chemin = os.path.join(dossier, "vault-ancre-migrations.json")
    if len(sys.argv) > 1:
        with open(chemin, "w", encoding="utf-8") as fichier:
            fichier.write("existant")
    accepte = portee["recevoir"](sys.stdin.buffer, sys.stdout, dossier)
    if accepte:
        assert os.stat(chemin).st_mode & 0o777 == 0o600
        with open(chemin, encoding="utf-8") as fichier:
            print(fichier.read())
    elif len(sys.argv) > 1:
        with open(chemin, encoding="utf-8") as fichier:
            assert fichier.read() == "existant"
`;
const recevoir = (preexistant) =>
  spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "-i",
      "--entrypoint",
      "python3",
      image,
      "-c",
      recepteur,
      ...(preexistant ? ["existant"] : []),
    ],
    { input: trameAncreMigrations(ancre), encoding: "utf8", timeout: 30000 },
  );
const recu = recevoir(false);
assert.equal(recu.status, 0, recu.stderr);
assert.match(recu.stdout, /^@VLA1 PRET\n@VLA1 OK\n/);
assert.deepEqual(JSON.parse(recu.stdout.trim().split(/\r?\n/).at(-1)), ancre);
const existant = recevoir(true);
assert.equal(existant.status, 0, existant.stderr);
assert.match(existant.stdout, /^@VLA1 PRET\n@VLA1 REFUS\n/);
const enfant = spawn(
  "docker",
  ["run", "--rm", "--network", "none", "-i", "--entrypoint", "python3", image, "-c", recepteur],
  { stdio: ["pipe", "pipe", "pipe"] },
);
let sortie = "";
let erreurs = "";
const canal = creerCanalAncreMigrations({ ancre, envoyer: (trame) => enfant.stdin.end(trame) });
enfant.stdout.setEncoding("utf8");
enfant.stderr.setEncoding("utf8");
enfant.stdout.on("data", (fragment) => {
  sortie += fragment;
  canal.ingerer(fragment);
});
enfant.stderr.on("data", (fragment) => {
  erreurs += fragment;
});
const fin = new Promise((resolve, reject) => {
  enfant.once("error", reject);
  enfant.once("close", resolve);
});
let minuterie;
try {
  const [, code] = await Promise.race([
    Promise.all([canal.resultat, fin]),
    new Promise((_, reject) => {
      minuterie = setTimeout(() => reject(new Error("Délai série dépassé.")), 30000);
    }),
  ]);
  assert.equal(code, 0, erreurs);
  assert.deepEqual(JSON.parse(sortie.trim().split(/\r?\n/).at(-1)), ancre);
} finally {
  clearTimeout(minuterie);
  enfant.kill();
}
const encoderBrut = (objet) => `@VLA1 ${Buffer.from(JSON.stringify(objet)).toString("base64")}\n`;
for (const trame of [
  "@VLA1 invalide\n",
  `@VLA1 ${Buffer.from('{"schemas":{},"schemas":{}}').toString("base64")}\n`,
  `@VLA1 ${"A".repeat(16384)}\n`,
  encoderBrut({ ...ancre, secret: "valeur-jetable" }),
  encoderBrut({ ...ancre, intention: { ...ancre.intention, cache: "0" } }),
]) {
  const rejet = decoder(trame);
  assert.notEqual(rejet.status, 0);
  assert.match(rejet.stderr, /ancre invalide/);
  assert.doesNotMatch(rejet.stderr, /valeur-jetable/);
}
console.log("Ancre : codecs JavaScript et Python compatibles ; trames invalides refusées.");
