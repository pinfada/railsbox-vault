// Essai #597 : un seul passage chronométré, de la désignation à ce que le coffre décide.
//
//   node tools/essai-fabrication-depuis-le-coffre/jouer.mjs <adresse> [--branche <nom>] \
//        [--sortie releve.json]
//
// Le rôle du service qui détiendrait le jeton de l'atelier est tenu ici par `gh`, avec la connexion
// déjà présente sur le poste. Tout le reste est lu sans jeton. Rien n'est publié sur un site : la
// distribution reste un artefact de l'exécution, que seul un compte GitHub connecté peut télécharger,
// et que GitHub efface au bout de sept jours.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as attendre } from "node:timers/promises";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";

import { verifierDistributionPourCreation } from "../../src/coquille/creation-epinglage.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
} from "../../src/coquille/identite-editeur.mjs";
import { examinerLeDepot, identifiantDeLaSource, lireLaDesignation } from "./designation.mjs";

const ATELIER = "pinfada/railsbox-vault";
const WORKFLOW = "distribuer-application.yml";
const VERSION = "1.0.0";
const PAUSE_MS = 60_000;

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { branche: { type: "string" }, sortie: { type: "string" } },
});

const depart = performance.now();
const etapes = [];
function noter(etape, detail = {}) {
  const secondes = Math.round((performance.now() - depart) / 100) / 10;
  etapes.push({ etape, secondes, ...detail });
  console.log(`${String(secondes).padStart(7)} s  ${etape}  ${JSON.stringify(detail)}`);
}

const gh = (...arguments_) =>
  execFileSync("gh", arguments_, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Une lecture sans jeton ; `null` si GitHub refuse (quota d'un visiteur : 60 par heure). */
async function lireSansJeton(chemin) {
  const reponse = await fetch(`https://api.github.com/repos/${ATELIER}/${chemin}`);
  return reponse.ok ? reponse.json() : null;
}

function lancer({ source, id }) {
  const corps = {
    ref: "main",
    inputs: {
      git_url: `https://github.com/${source.depot}`,
      git_ref: source.commit,
      id,
      version: VERSION,
    },
  };
  const chemin = `repos/${ATELIER}/actions/workflows/${WORKFLOW}/dispatches`;
  // Sans cette version, GitHub lance la fabrication mais ne rend pas son numéro (204, corps vide).
  const version = "X-GitHub-Api-Version: 2026-03-10";
  const sortie = execFileSync("gh", ["api", "-X", "POST", "-H", version, chemin, "--input", "-"], {
    encoding: "utf8",
    input: JSON.stringify(corps),
  });
  return sortie === "" ? null : JSON.parse(sortie).workflow_run_id;
}

async function suivre(execution) {
  let derniere = null;
  let refusSansJeton = 0;
  for (;;) {
    const travaux = await lireSansJeton(`actions/runs/${execution}/jobs`);
    if (travaux === null) refusSansJeton += 1;
    const travail = (
      travaux ?? JSON.parse(gh("api", `repos/${ATELIER}/actions/runs/${execution}/jobs`))
    ).jobs[0];
    const courante = travail?.steps?.find(({ status }) => status === "in_progress")?.name ?? null;
    if (courante !== null && courante !== derniere) noter("avancement", { courante });
    derniere = courante ?? derniere;
    if (travail?.status === "completed") {
      const { conclusion, started_at: debut, completed_at: fin } = travail;
      const secondesDeCi = (Date.parse(fin) - Date.parse(debut)) / 1000;
      const parEtape = travail.steps
        .map(({ name, started_at: a, completed_at: b }) => ({
          nom: name,
          secondes: (Date.parse(b) - Date.parse(a)) / 1000,
        }))
        .filter(({ secondes }) => secondes >= 5);
      return { conclusion, secondesDeCi, parEtape, refusSansJeton };
    }
    await attendre(PAUSE_MS);
  }
}

async function empreinteDecompressee(chemin) {
  const hachage = createHash("sha256");
  for await (const bloc of createReadStream(chemin).pipe(createGunzip())) hachage.update(bloc);
  return hachage.digest("hex");
}

/** Relit les morceaux reçus contre les empreintes du descripteur. */
async function relireLesMorceaux(dossier, descripteur) {
  const { rootfs, paquet, graine, instantane } = descripteur;
  const morceaux = [rootfs, paquet, graine, instantane?.etat, instantane?.delta].filter(Boolean);
  let octets = 0;
  for (const { nom, sha256 } of morceaux) {
    octets += (await stat(join(dossier, nom))).size;
    if ((await empreinteDecompressee(join(dossier, nom))) !== sha256) {
      throw new Error(`Empreinte fausse : ${nom}`);
    }
  }
  return { morceaux: morceaux.length, octets };
}

/** Le code du produit, tel quel, sur les octets reçus ; seul le transport lit le dossier local. */
function demanderAuCoffre(dossier, { bundle, verifierBundle } = {}) {
  return verifierDistributionPourCreation({
    fragment: `#ouvrir=github.com/${ATELIER}`,
    origine: "https://coffre.essai",
    recuperer: async (adresse) => {
      const nom = String(adresse).split("/").at(-1);
      if (nom.endsWith(".sigstore.json")) {
        return bundle ? Response.json(bundle) : new Response(null, { status: 404 });
      }
      return new Response(await readFile(join(dossier, nom)), {
        headers: { "Content-Type": "application/json" },
      });
    },
    racine: async () =>
      JSON.parse(
        await readFile(new URL("../../vendor/sigstore/trusted_root.json", import.meta.url), "utf8"),
      ),
    ...(verifierBundle ? { verifierBundle } : {}),
  });
}

/** SIMULÉ : ce que rendrait le vérificateur si le workflow de référence avait signé ces octets. */
function signatureSimulee(octets) {
  const uri = `https://github.com/${ATELIER}/${IDENTITE_REFERENCE.workflow}@refs/tags/v${VERSION}`;
  return async () => ({
    ok: true,
    certificat: {
      emetteur: EMETTEUR_GITHUB_ACTIONS,
      runner: RUNNER_GITHUB_HEBERGE,
      urlDepot: `https://github.com/${ATELIER}`,
      idDepot: IDENTITE_REFERENCE.idDepot,
      reference: `refs/tags/v${VERSION}`,
      san: uri,
      buildSignerUri: uri,
    },
    sujets: [
      {
        nom: "application.json",
        digest: { sha256: createHash("sha256").update(octets).digest("hex") },
      },
    ],
  });
}

const designation = lireLaDesignation(positionals[0]);
if (!designation.ok) throw new Error(`Désignation refusée : ${designation.raison}`);
noter("projet désigné", { depot: designation.depot });

const source = await examinerLeDepot({ depot: designation.depot, branche: options.branche });
if (!source.ok) throw new Error(`Projet refusé : ${source.raison}`);
noter("projet examiné, sans jeton", source);

const id = identifiantDeLaSource(source.idDepot);
const execution = lancer({ source, id });
if (!execution) throw new Error("GitHub n'a pas rendu le numéro de l'exécution.");
noter("fabrication lancée", { execution });

const suivi = await suivre(execution);
noter("fabrication finie", suivi);

let coffre = null;
if (suivi.conclusion === "success") {
  const dossier = await mkdtemp(join(tmpdir(), "essai-597-"));
  gh(
    "run",
    "download",
    String(execution),
    "-R",
    ATELIER,
    "-n",
    `distribution-${id}`,
    "-D",
    dossier,
  );
  const recu = join(dossier, "artifacts");
  const octets = await readFile(join(recu, "application.json"));
  const descripteur = JSON.parse(octets);
  noter("distribution reçue", {
    application: descripteur.application,
    ...(await relireLesMorceaux(recu, descripteur)),
  });
  const resume = ({ ok, code = null, raison = null, version = null }) => ({
    ok,
    code,
    raison,
    version,
  });
  coffre = {
    telleQuelle: resume(await demanderAuCoffre(recu)),
    signatureSimulee: resume(
      await demanderAuCoffre(recu, { bundle: {}, verifierBundle: signatureSimulee(octets) }),
    ),
  };
  noter("décision du coffre", coffre);
}

if (options.sortie) {
  const releve = { jour: new Date().toISOString(), source, execution, suivi, coffre, etapes };
  await writeFile(options.sortie, `${JSON.stringify(releve, null, 2)}\n`);
}
