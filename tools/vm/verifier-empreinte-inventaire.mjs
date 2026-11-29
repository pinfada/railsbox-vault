// Compare les empreintes Ruby et JavaScript d'une image expérimentale sans monter de coffre.
import { spawnSync } from "node:child_process";
import { empreinteInventaire } from "../../src/vm/empreinte-inventaire.mjs";

const image = process.argv[2];
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image ?? ""))
  throw new Error("Une image expérimentale est requise.");
const programme =
  'i=JSON.parse(File.read("/app/db/.vault-inventaire.json")); puts JSON.generate(i); puts Digest::SHA256.hexdigest(JSON.generate(i.fetch("migrations").sort.to_h.transform_values(&:sort)))';
const resultat = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "--network",
    "none",
    "--entrypoint",
    "ruby",
    image,
    "-rjson",
    "-rdigest",
    "-e",
    programme,
  ],
  { encoding: "utf8", timeout: 30000 },
);
if (resultat.error || resultat.status !== 0) throw new Error("Inventaire expérimental illisible.");
const [json, empreinteRuby] = resultat.stdout.trim().split(/\r?\n/);
const empreinteJs = await empreinteInventaire(JSON.parse(json));
if (empreinteJs !== empreinteRuby) throw new Error("Empreintes Ruby et JavaScript différentes.");
console.log(`Inventaire : empreintes Ruby et JavaScript identiques (${empreinteJs}).`);
