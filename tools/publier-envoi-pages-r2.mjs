#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { commandeDeWrangler, secretsManquants } from "./publier-envoi.mjs";

const SECRETS_R2 = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];
const NOM_BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;
const COMPTE = /^[a-f0-9]{32}$/u;

async function lireProjetPages(projet, environnement) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${environnement.CLOUDFLARE_ACCOUNT_ID}/pages/projects/${projet}`;
  try {
    const reponse = await fetch(url, {
      headers: { Authorization: `Bearer ${environnement.CLOUDFLARE_API_TOKEN}` },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (reponse.ok) {
      const { result, success } = await reponse.json();
      if (success && result) return result;
    }
  } catch {
    // Le corps de la réponse et les paramètres d'authentification restent privés.
  }
  throw new Error(`Configuration du projet Pages illisible : ${projet}.`);
}

function endpointR2(compte, jurisdiction) {
  if (!jurisdiction || jurisdiction === "default") {
    return `https://${compte}.r2.cloudflarestorage.com`;
  }
  if (jurisdiction === "eu" || jurisdiction === "fedramp") {
    return `https://${compte}.${jurisdiction}.r2.cloudflarestorage.com`;
  }
  throw new Error("Juridiction R2 non prise en charge.");
}

async function verifierLesObjets(objets, bucket, endpoint, environnement) {
  const dossier = await mkdtemp(join(tmpdir(), "vault-objet-r2-"));
  const fichier = join(dossier, "objet");
  const env = {
    PATH: environnement.PATH,
    AWS_ACCESS_KEY_ID: environnement.R2_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: environnement.R2_SECRET_ACCESS_KEY,
    AWS_ENDPOINT_URL_S3: endpoint,
    AWS_DEFAULT_REGION: "auto",
    AWS_CONFIG_FILE: "/dev/null",
    AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
    AWS_EC2_METADATA_DISABLED: "true",
    AWS_PAGER: "",
    AWS_RESPONSE_CHECKSUM_VALIDATION: "when_required",
  };
  try {
    for (const { cle, sha256, octets } of objets) {
      const lecture = spawnSync(
        "aws",
        ["s3api", "get-object", "--bucket", bucket, "--key", cle, fichier],
        { env, stdio: "ignore", timeout: 180_000, killSignal: "SIGKILL" },
      );
      if (lecture.status !== 0) {
        throw new Error(
          `Objet R2 illisible : ${cle}. Vérifier le transfert et l'accès en lecture.`,
        );
      }
      const hash = createHash("sha256");
      let recus = 0;
      for await (const partie of createReadStream(fichier)) {
        recus += partie.length;
        hash.update(partie);
      }
      if (recus !== octets || hash.digest("hex") !== sha256) {
        throw new Error(`Objet R2 différent de l'inventaire : ${cle}.`);
      }
      await rm(fichier);
      console.log(`Objet R2 vérifié : ${cle} (${octets} octets).`);
    }
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
}

export async function publierLaDistribution(
  { dossier, projets, bucket, envoyer, environnement },
  lireProjet = lireProjetPages,
) {
  dossier = resolve(dossier);
  const cibles = [
    { cwd: join(dossier, "application"), arbre: ".", projet: projets.application },
    { cwd: dossier, arbre: "coquille", projet: projets.coquille },
  ].map((cible) => ({ ...cible, ...commandeDeWrangler(cible) }));
  if (projets.application === projets.coquille) {
    throw new Error("L'application et la coquille exigent deux projets Pages distincts.");
  }
  const manifeste = JSON.parse(await readFile(join(dossier, "r2.json"), "utf8"));
  const objets = Object.values(manifeste.objets);
  for (const { cle, sha256, octets } of objets) {
    if (
      !/^[a-f0-9]{64}$/u.test(sha256) ||
      cle !== `sha256/${sha256}` ||
      !Number.isSafeInteger(octets) ||
      octets <= 0
    ) {
      throw new Error("Le manifeste R2 contient un objet invalide.");
    }
  }
  const manquants = envoyer ? secretsManquants(environnement) : [];
  if (envoyer && objets.length > 0) {
    manquants.push(...SECRETS_R2.filter((nom) => !(environnement[nom] ?? "").trim()));
  }
  if (!envoyer || manquants.length > 0) {
    const raison = envoyer ? `Secrets absents (${manquants.join(", ")}).` : "Répétition demandée.";
    console.log(`${raison} Pages + R2, RIEN N'A ÉTÉ ENVOYÉ.`);
    for (const { cle, octets } of objets)
      console.log(`Vérification R2 prévue : ${cle} (${octets} octets).`);
    for (const { cwd, programme, arguments: args } of cibles) {
      console.log(`Depuis ${cwd} : ${[programme, ...args].join(" ")}`);
    }
    return;
  }
  if (!COMPTE.test(environnement.CLOUDFLARE_ACCOUNT_ID)) {
    throw new Error("Identifiant de compte Cloudflare invalide.");
  }
  if (objets.length > 0 && !NOM_BUCKET.test(bucket ?? ""))
    throw new Error("Nom de bucket R2 invalide.");

  const [application, coquille] = await Promise.all(
    cibles.map(({ projet }) => lireProjet(projet, environnement)),
  );
  if (application.production_branch !== "main" || coquille.production_branch !== "main") {
    throw new Error("La branche de production doit être main sur les deux projets Pages.");
  }
  for (const [projet, origine] of [
    [application, manifeste.origineApplication],
    [coquille, manifeste.origineCoquille],
  ]) {
    const url = new URL(origine);
    if (
      url.protocol !== "https:" ||
      url.port ||
      ![projet.subdomain, ...(projet.domains ?? [])].includes(url.hostname)
    ) {
      throw new Error("Une origine HTTPS de l'inventaire ne correspond pas à son projet Pages.");
    }
  }
  if (objets.length > 0) {
    const liaison = coquille.deployment_configs?.production?.r2_buckets?.VAULT_ARTEFACTS;
    if (liaison?.name !== bucket) {
      throw new Error("La liaison VAULT_ARTEFACTS de production doit viser le bucket demandé.");
    }
    const endpoint = endpointR2(environnement.CLOUDFLARE_ACCOUNT_ID, liaison.jurisdiction);
    await verifierLesObjets(objets, bucket, endpoint, environnement);
  }

  const env = { ...environnement };
  for (const nom of SECRETS_R2) delete env[nom];
  for (const { projet, cwd, programme, arguments: args } of cibles) {
    const envoi = spawnSync(programme, args, { cwd, env, stdio: "inherit" });
    if (envoi.status !== 0) throw new Error(`Envoi Pages interrompu : ${projet}.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, dossier, application, coquille, bucket] = process.argv.slice(2);
    if (
      !["--repetition", "--envoyer"].includes(mode) ||
      !dossier ||
      !application ||
      !coquille ||
      process.argv.length > 7
    ) {
      throw new Error(
        "Usage : node tools/publier-envoi-pages-r2.mjs --repetition|--envoyer <distribution> <projet-app> <projet-coquille> [bucket]",
      );
    }
    await publierLaDistribution({
      dossier,
      projets: { application, coquille },
      bucket,
      envoyer: mode === "--envoyer",
      environnement: process.env,
    });
  } catch (erreur) {
    console.error(erreur.message);
    process.exitCode = 1;
  }
}
