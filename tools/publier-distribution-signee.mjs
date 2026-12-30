// Prépare les données de l'éditeur pour GitHub Pages, puis relit la distribution signée
// avec le même vérificateur hors ligne que la coquille (ADR 0059).
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formeDuDescripteur } from "../src/coquille/descripteur-applicatif.mjs";
import { verifierDistributionSignee } from "../src/coquille/distribution-signee.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  estUnIdentifiantDeDepot,
  estUnTagValide,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  WORKFLOW_APPLICATION_TIERCE,
} from "../src/coquille/identite-editeur.mjs";
import { estUnDepotDeDistribution, prefixeDuRelais } from "../src/coquille/lien-distribution.mjs";
import { estUnFichierDuRelais } from "../src/coquille/relais-distribution.mjs";
import { pointeurLatest, PREFIXE_REFERENCE } from "./build-reference-image/manifest.mjs";
import { copierArtefactDeLImage, fichiersDeLImage } from "./publier-image.mjs";

const DESCRIPTEUR = "application.json";
const BUNDLE = "application.json.sigstore.json";
const LATEST = "latest.json";
const RACINE_TUF = new URL("../vendor/sigstore/trusted_root.json", import.meta.url);

function prefixeDuDepot(depot) {
  const prefixe = prefixeDuRelais(depot);
  if (prefixe === null) throw new Error("Dépôt de publication invalide.");
  return prefixe;
}

export async function preparerDistribution({ source, site, depot, tag }) {
  const prefixe = prefixeDuDepot(depot);
  const descripteur = JSON.parse(await readFile(join(source, DESCRIPTEUR), "utf8"));
  const prefixeAttendu =
    descripteur?.prefixeDesArtefacts === PREFIXE_REFERENCE ? PREFIXE_REFERENCE : prefixe;
  const forme = formeDuDescripteur(descripteur, { prefixeAttendu, autoriserParametres: true });
  if (!forme.valide) throw new Error(`Descripteur refusé (${forme.motif}).`);
  const latest = pointeurLatest(descripteur.application.version, tag);
  const fichiers = fichiersDeLImage(descripteur);
  for (const { nom } of fichiers) {
    if (!estUnFichierDuRelais(nom) || [DESCRIPTEUR, BUNDLE, LATEST].includes(nom)) {
      throw new Error(`Nom d'artefact refusé par le relais : ${nom}.`);
    }
  }
  await mkdir(site);
  const destination = join(site, "artifacts");
  await mkdir(destination);
  for (const fichier of fichiers) {
    const depuis = join(source, "reference-image", fichier.nom);
    await copierArtefactDeLImage(fichier, depuis, join(destination, fichier.nom));
  }
  descripteur.prefixeDesArtefacts = prefixe;
  await writeFile(join(destination, DESCRIPTEUR), `${JSON.stringify(descripteur, null, 2)}\n`);
  await writeFile(join(destination, LATEST), `${JSON.stringify(latest)}\n`);
}

export async function verifierDistribution(
  { site, depot, tag, epinglage },
  { verifierBundle } = {},
) {
  const dossier = join(site, "artifacts");
  const octets = await readFile(join(dossier, DESCRIPTEUR));
  const bundle = await readFile(join(dossier, BUNDLE));
  const racine = JSON.parse(await readFile(RACINE_TUF, "utf8"));
  const verdict = await verifierDistributionSignee(
    { bundle, octets, racine, epinglage, tag },
    { verifierBundle },
  );
  if (!verdict.ok)
    throw new Error(`Vérification Sigstore refusée (${verdict.code}, ${verdict.raison}).`);
  const descripteur = JSON.parse(octets);
  const forme = formeDuDescripteur(descripteur, {
    prefixeAttendu: prefixeDuDepot(depot),
    autoriserParametres: true,
  });
  if (!forme.valide) throw new Error(`Descripteur signé refusé (${forme.motif}).`);
  const latest = await readFile(join(dossier, LATEST), "utf8");
  if (latest !== `${JSON.stringify(pointeurLatest(verdict.version, tag))}\n`) {
    throw new Error("latest.json diverge de la version signée.");
  }
}

export function contexteDePublication(env) {
  const depot = env.GITHUB_REPOSITORY;
  const reference = env.GITHUB_REF;
  const tag = env.GITHUB_REF_NAME;
  const epinglage =
    depot === IDENTITE_REFERENCE.depot
      ? IDENTITE_REFERENCE
      : {
          depot,
          idDepot: env.GITHUB_REPOSITORY_ID,
          workflow: WORKFLOW_APPLICATION_TIERCE,
          emetteur: EMETTEUR_GITHUB_ACTIONS,
          runner: RUNNER_GITHUB_HEBERGE,
        };
  if (
    !estUnDepotDeDistribution(depot) ||
    !estUnIdentifiantDeDepot(env.GITHUB_REPOSITORY_ID) ||
    env.GITHUB_REPOSITORY_ID !== epinglage.idDepot ||
    !estUnTagValide(tag) ||
    reference !== `refs/tags/${tag}` ||
    env.GITHUB_WORKFLOW_REF !== `${depot}/${epinglage.workflow}@${reference}`
  ) {
    throw new Error("La distribution exige le workflow de l'éditeur sur une étiquette vX.Y.Z.");
  }
  return { source: "artifacts", site: "site-distribution", depot, tag, epinglage };
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const contexte = contexteDePublication(process.env);
  if (process.argv[2] === "preparer") await preparerDistribution(contexte);
  else if (process.argv[2] === "verifier") await verifierDistribution(contexte);
  else throw new Error("Usage : node tools/publier-distribution-signee.mjs preparer|verifier");
}
