import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, readFile, writeFile, readdir, lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { empreinteDesEntrees } from "../reemployer-image-publiee.mjs";
import { copierLImage } from "../publier-image.mjs";

const dossier = "artifacts/reference-image";
const index = "artifacts/empreintes-ci.json";
export async function inventaire(racine, cle) {
  const fichiers = ["artifacts/application.json", "tools/build-reference-image/manifest.json"];
  const entrees = await readdir(join(racine, dossier), { withFileTypes: true });
  for (const entree of entrees) {
    if (!entree.isFile()) throw Error("Entrée inattendue dans l'image : " + entree.name);
    fichiers.push(dossier + "/" + entree.name);
  }
  if (!entrees.length) throw Error("Image vide");
  const empreintes = {};
  for (const f of fichiers.sort()) {
    const chemin = join(racine, f);
    if (!(await lstat(chemin)).isFile()) throw Error("Fichier requis : " + f);
    const h = createHash("sha256");
    for await (const bloc of createReadStream(chemin)) h.update(bloc);
    empreintes[f] = h.digest("hex");
  }
  return { cle, empreintes };
}
export async function verifier(racine, cle) {
  const attendu = JSON.parse(await readFile(join(racine, index), "utf8"));
  if (!isDeepStrictEqual(attendu, await inventaire(racine, cle)))
    throw Error("Cache refusé : entrées ou octets différents");
}
async function principal(mode) {
  const racine = process.cwd();
  const cle = [
    process.platform,
    process.arch,
    process.version,
    empreinteDesEntrees(racine, "HEAD"),
  ].join("-");
  if (mode === "cle") return appendFile(process.env.GITHUB_OUTPUT, "cle=" + cle + "\n");
  if (mode === "verifier") await verifier(racine, cle);
  else if (mode !== "indexer") throw Error("Commande image invalide");
  // Réutiliser les contrôles du publieur, y compris les tailles et les empreintes après décompression.
  const destination = await mkdtemp(join(tmpdir(), "vault-ci-"));
  try {
    await copierLImage({ racine, destination });
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
  if (mode === "indexer") await writeFile(index, JSON.stringify(await inventaire(racine, cle)));
  console.log("Image vérifiée", cle);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await principal(process.argv[2]);
