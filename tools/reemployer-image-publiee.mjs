// Reprend les octets déjà publiés. Ce job ne reçoit ni les accès Pages ni les accès R2.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { formeDeLInstantane } from "../src/vm/instantane-distribue/liaison.mjs";
import { CHEMIN_DU_DESCRIPTEUR, copierLImage } from "./publier-image.mjs";
import { CONTRAT_INVENTAIRE, verifierArbre } from "./publier-inventaire.mjs";

// Recette de `image:build`, sources du guest et de Rails (le précédent est épinglé par SHA dans
// sources.json), contexte Docker, environnement Node/npm et imports partagés. Une extension
// de la recette à d'autres entrées doit compléter ce périmètre.
const ENTREES = [
  ".gitattributes",
  ".node-version",
  ".npmrc",
  "package.json",
  "package-lock.json",
  "apps/reference",
  "tools/build-reference-image",
  "tools/instantane-distribue",
  "tools/paquet",
  "src/coquille/dephasage.mjs",
  "src/coquille/identite-editeur.mjs",
  "src/coquille/refus-de-coquille.mjs",
  "src/vm/magasin-d-artefacts.mjs",
  "src/vm/sha256-stream.mjs",
  "vendor/v86",
];

export function empreinteDesEntrees(dossier, commit) {
  const arbre = execFileSync("git", ["ls-tree", "-z", commit, "--", ...ENTREES], { cwd: dossier });
  return createHash("sha256").update(arbre).digest("hex");
}

export async function choisirPublication({
  enLigne,
  origine,
  empreinteCourante,
  empreinteDuCommit,
  executions,
  inventaireDuRun,
}) {
  const commit = enLigne?.commit?.empreinte;
  if (
    !enLigne ||
    enLigne.origine !== origine ||
    !isDeepStrictEqual(enLigne.contrat, CONTRAT_INVENTAIRE) ||
    enLigne.complet !== true ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    !/^[a-f0-9]{64}$/.test(enLigne.empreinteDeRacine) ||
    empreinteDuCommit(commit) !== empreinteCourante
  ) {
    return null;
  }
  for await (const { id, envoye } of executions(commit)) {
    if (envoye && isDeepStrictEqual(enLigne, await inventaireDuRun(id))) return id;
  }
  return null;
}

export async function reprendreImage(dossier, horsBande, destination) {
  const { inventaire, ecarts } = await verifierArbre(dossier);
  if (!isDeepStrictEqual(inventaire, horsBande) || !ecarts.conforme) {
    throw new Error(
      "Inventaire ou octets de la coquille archivée non conformes à l’inventaire hors bande.",
    );
  }
  const descripteur = JSON.parse(await readFile(join(dossier, CHEMIN_DU_DESCRIPTEUR), "utf8"));
  if (formeDeLInstantane(descripteur.instantane) !== null) return null;
  return copierLImage({ racine: dossier, destination });
}

function api(chemin) {
  return JSON.parse(execFileSync("gh", ["api", chemin], { encoding: "utf8" }));
}

async function inventaireEnLigne(origine) {
  const adresse = new URL("/inventaire.json", origine);
  if (adresse.protocol !== "https:") return null;
  try {
    const reponse = await fetch(adresse, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    return reponse.ok ? await reponse.json() : null;
  } catch {
    return null;
  }
}

async function* executionsEnvoyees(depot, commit) {
  const { workflow_runs: runs } = api(
    `repos/${depot}/actions/workflows/publication.yml/runs?branch=main&event=workflow_dispatch&status=success&head_sha=${commit}&per_page=100`,
  );
  for (const { id, head_sha, run_attempt } of runs) {
    if (head_sha !== commit) continue;
    const { jobs } = api(
      `repos/${depot}/actions/runs/${id}/attempts/${run_attempt}/jobs?per_page=100`,
    );
    yield {
      id,
      envoye: jobs.some(
        ({ name, conclusion }) => name === "Envoyer chez l'hébergeur" && conclusion === "success",
      ),
    };
  }
}

function telecharger(depot, id, nom, dossier) {
  execFileSync(
    "gh",
    ["run", "download", String(id), "--repo", depot, "--name", nom, "--dir", dossier],
    {
      stdio: "inherit",
    },
  );
}

async function inventaireArchive(depot, id, dossier) {
  const { artifacts } = api(`repos/${depot}/actions/runs/${id}/artifacts?per_page=100`);
  const noms = new Set(artifacts.filter(({ expired }) => !expired).map(({ name }) => name));
  if (!noms.has("publication-inventaires") || !noms.has("publication-coquille")) return null;
  const chemin = join(dossier, String(id));
  telecharger(depot, id, "publication-inventaires", chemin);
  return JSON.parse(
    await readFile(join(chemin, "artifacts/publication/coquille/inventaire.json"), "utf8"),
  );
}

async function principal() {
  const {
    GITHUB_REPOSITORY: depot,
    GITHUB_OUTPUT: sortie,
    VAULT_ORIGINE_COQUILLE: origine,
  } = process.env;
  const racine = process.cwd();
  const empreinteCourante = empreinteDesEntrees(racine, "HEAD");
  console.log(`Empreinte des entrées de fabrication : ${empreinteCourante}`);
  const dossier = await mkdtemp(join(tmpdir(), "vault-image-publiee-"));
  try {
    const enLigne = await inventaireEnLigne(origine);
    const id = await choisirPublication({
      enLigne,
      origine,
      empreinteCourante,
      empreinteDuCommit: (commit) => {
        const connu = spawnSync("git", ["cat-file", "-e", `${commit}^{commit}`]);
        return connu.status === 0 ? empreinteDesEntrees(racine, commit) : null;
      },
      executions: (commit) => executionsEnvoyees(depot, commit),
      inventaireDuRun: (id) => inventaireArchive(depot, id, dossier),
    });
    if (id === null) {
      console.log(
        "Aucune image publiée vérifiable pour ces entrées. Fabrication de l’image de référence.",
      );
      return;
    }
    const archive = join(dossier, "coquille");
    telecharger(depot, id, "publication-coquille", archive);
    if ((await reprendreImage(archive, enLigne, racine)) === null) {
      console.log("L’image publiée ne fournit pas d’instantané valide. Fabrication de l’image.");
      return;
    }
    const preuve = `Image reprise depuis la publication ${id}, inventaire ${enLigne.empreinteDeRacine}.`;
    console.log(preuve);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${preuve}\n`);
    if (sortie) await appendFile(sortie, `run_id=${id}\n`);
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await principal();
}
