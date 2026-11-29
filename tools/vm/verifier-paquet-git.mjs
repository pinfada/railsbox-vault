// Vérification d'un paquet fraîchement fabriqué : démarre son image et une copie de sa graine.
// Le banc utilise le rootfs local existant et un disque temporaire, jamais le volume de l'utilisateur.
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { demarrerVm, pause, RACINE_DEPOT } from "./boot-reference.mjs";

const sortie = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Indiquer le dossier contenant paquet.json.");
const paquet = JSON.parse(readFileSync(join(sortie, "paquet.json"), "utf8"));
const dossierSource = join(RACINE_DEPOT, "artifacts", "reference-image");
const manifeste = JSON.parse(
  readFileSync(join(RACINE_DEPOT, "tools", "build-reference-image", "manifest.json"), "utf8"),
);
const parentTemporaire = resolve(tmpdir());
const dossier = mkdtempSync(join(parentTemporaire, "vault-preuve-boot-"));
if (dirname(resolve(dossier)) !== parentTemporaire) {
  throw new Error("Dossier temporaire inattendu : opération refusée.");
}
let vm;
try {
  for (const role of ["rootfs", "kernel", "initrd", "bios", "vgaBios"]) {
    const nom = manifeste.boot[role];
    linkSync(join(dossierSource, nom), join(dossier, nom));
  }
  linkSync(join(sortie, paquet.image.name), join(dossier, paquet.image.name));
  copyFileSync(join(sortie, paquet.graine.name), join(dossier, paquet.graine.name));
  manifeste.boot.paquet = paquet.image.name;
  manifeste.boot.graine = paquet.graine.name;
  manifeste.artifacts.push({
    name: paquet.image.name,
    byteSize: paquet.image.byteSize,
    sha256: paquet.image.sha256,
  });
  const journal = [];
  console.log(
    `Démarrage de ${paquet.application.id} ${paquet.application.version} sur une graine copiée…`,
  );
  const debut = Date.now();
  vm = await demarrerVm({
    manifeste,
    dossierArtefacts: dossier,
    surJournal: (ligne) => journal.push(ligne),
  });
  let reponse;
  while (Date.now() - debut < 900_000) {
    try {
      reponse = await vm.requete("GET", "/", { delaiMs: 5000 });
      break;
    } catch {
      await pause(2000);
    }
  }
  if (!reponse)
    throw new Error(`Aucune réponse Rails ; dernières lignes : ${journal.slice(-10).join(" | ")}`);
  if (reponse.statut >= 500)
    throw new Error(
      `Rails répond HTTP ${reponse.statut} ; dernières lignes : ${journal.slice(-10).join(" | ")}`,
    );
  console.log(`Réponse HTTP ${reponse.statut} en ${((Date.now() - debut) / 1000).toFixed(1)} s.`);
  const html = await vm.requete("GET", "/", { entetes: [["Accept", "text/html"]] });
  console.log(
    `Accueil HTML : HTTP ${html.statut}${html.entetes.location ? `, redirection ${html.entetes.location}` : ""}.`,
  );
  if (html.statut >= 300 && html.statut < 400 && html.entetes.location) {
    const cible = new URL(html.entetes.location, "http://127.0.0.1");
    if (cible.origin !== "http://127.0.0.1")
      throw new Error("Redirection HTML vers une origine externe : contrôle arrêté.");
    const page = await vm.requete("GET", `${cible.pathname}${cible.search}`, {
      entetes: [["Accept", "text/html"]],
    });
    const corps = new TextDecoder().decode(page.corps);
    console.log(
      `Page après redirection : HTTP ${page.statut}, champ de mot de passe ${/type=["']password["']/i.test(corps) ? "présent" : "absent"}.`,
    );
    if (page.statut >= 500)
      throw new Error(`Page après redirection en erreur HTTP ${page.statut}.`);
  }
} finally {
  await vm?.arreter();
  rmSync(dossier, { recursive: true, force: true });
}
