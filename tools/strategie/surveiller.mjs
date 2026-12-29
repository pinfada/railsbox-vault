import { watch } from "node:fs";
import { spawn } from "node:child_process";
import { sep } from "node:path";

// Un seul passage à la fois. Si une sauvegarde arrive pendant les tests,
// relire tout le diff à la fin pour couvrir aussi les renommages et suppressions.
let minuterie;
let actif = false;
let enAttente = false;
function lancer() {
  if (actif) {
    enAttente = true;
    return;
  }
  actif = true;
  const enfant = spawn(
    process.execPath,
    ["tools/strategie/selection.mjs", "t0", ...process.argv.slice(2)],
    { stdio: "inherit" },
  );
  enfant.on("exit", (code) => {
    actif = false;
    console.log(code === 0 ? "T0 réussi" : "T0 en échec", "— attente de la prochaine sauvegarde");
    if (enAttente) {
      enAttente = false;
      lancer();
    }
  });
}
const surveiller = (racine, recursive) =>
  watch(racine, { recursive }, (_, chemin) => {
    if (
      !chemin ||
      chemin.split(sep).includes("node_modules") ||
      !/\.(?:[cm]?js|json|ya?ml|css|html|rb|erb|md)$/.test(chemin)
    )
      return;
    clearTimeout(minuterie);
    minuterie = setTimeout(lancer, 250);
  });
surveiller(".", false);
for (const racine of ["src", "public", "tests", "tools", "apps", ".github"])
  surveiller(racine, true);
lancer();
