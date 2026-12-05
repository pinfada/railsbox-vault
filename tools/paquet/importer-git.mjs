import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adresseDuDepot } from "./source-git.mjs";

export function verifierDocker(executer = spawnSync) {
  const resultat = executer("docker", ["info", "--format", "{{.OSType}}"], {
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  if (resultat.error?.code === "ENOENT") {
    throw new Error(
      "Docker est introuvable. Installez Docker Desktop, puis relancez la fabrication.",
    );
  }
  if (resultat.error || resultat.status !== 0) {
    throw new Error(
      "Le moteur Docker ne répond pas. Démarrez Docker Desktop, attendez qu'il soit prêt, puis réessayez.",
    );
  }
  const systeme = resultat.stdout.trim();
  if (systeme === "windows") {
    throw new Error(
      "Docker utilise des conteneurs Windows. Activez les conteneurs Linux dans Docker Desktop, puis réessayez.",
    );
  }
  if (systeme !== "linux")
    throw new Error(
      "Impossible de déterminer le type de conteneurs Docker. Vérifiez que les conteneurs Linux sont activés, puis réessayez.",
    );
}

export function verifierLesAssets(source) {
  const verrou = join(source, "Gemfile.lock");
  if (!existsSync(verrou)) {
    throw new Error(
      "Le dépôt ne contient pas de Gemfile.lock. Enregistrez ce fichier dans le dépôt pour fixer les dépendances.",
    );
  }
  const texte = readFileSync(verrou, "utf8");
  const pipelines = [
    ...texte.matchAll(
      /^ {4}(jsbundling-rails|cssbundling-rails|webpacker|shakapacker|vite_rails|vite_ruby) \(/gm,
    ),
  ].map((m) => m[1]);
  if (pipelines.length) {
    throw new Error(
      `Les assets utilisent ${pipelines.join(", ")} : cette fabrication ne prend pas encore en charge leur compilation avec Node ni toutes leurs sorties.`,
    );
  }
  if (/^ {4}image_processing \(/m.test(texte)) {
    return [
      "Attention : l'application inclut image_processing. Les outils natifs de traitement d'images ne sont pas fournis par le runtime actuel ; les variantes et miniatures peuvent échouer si l'application les utilise. Vérifiez cette fonction avant publication.",
    ];
  }
  return [];
}

export async function importerDepuisGit(url) {
  adresseDuDepot(url);
  throw new Error(
    "La sortie isolee et la distribution actualisable ne sont pas encore disponibles.",
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  importerDepuisGit(process.argv[2]).catch((erreur) => {
    console.error(`Impossible de fabriquer le paquet : ${erreur.message}`);
    process.exitCode = 1;
  });
}
