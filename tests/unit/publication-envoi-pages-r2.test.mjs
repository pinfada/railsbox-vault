import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { publierLaDistribution } from "../../tools/publier-envoi-pages-r2.mjs";

const COMPTE = "a".repeat(32);
const BUCKET = "vault-beta";
const PROJETS = { application: "vault-app", coquille: "vault-shell" };

async function distribution(t, { contenuDistant = "image", absence = false } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), "envoi-pages-r2-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, "application"));
  await mkdir(join(dossier, "coquille"));
  const sha256 = createHash("sha256").update("image").digest("hex");
  await writeFile(
    join(dossier, "r2.json"),
    JSON.stringify({
      origineApplication: "https://vault-app.pages.dev",
      origineCoquille: "https://vault.example",
      objets: {
        "/artifacts/demo/image.gz": { cle: `sha256/${sha256}`, octets: 5, sha256 },
      },
    }),
  );
  const trace = join(dossier, "appels");
  await writeFile(trace, "");
  await writeFile(
    join(dossier, "aws"),
    `#!/bin/sh
test "$AWS_ENDPOINT_URL_S3" = "https://${COMPTE}.eu.r2.cloudflarestorage.com" || exit 1
test -n "$AWS_ACCESS_KEY_ID" && test -z "$CLOUDFLARE_API_TOKEN" || exit 1
printf 's3 %s\\n' "$*" >> "${trace}"
${absence ? "exit 1" : `printf '%s' '${contenuDistant}' > "$7"`}
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(dossier, "npx"),
    `#!/bin/sh
test -n "$CLOUDFLARE_API_TOKEN" && test -z "$R2_SECRET_ACCESS_KEY" || exit 1
printf 'pages %s %s\\n' "$PWD" "$*" >> "${trace}"
`,
    { mode: 0o755 },
  );
  return {
    dossier,
    lireTrace: () => readFile(trace, "utf8"),
    environnement: {
      PATH: dossier,
      CLOUDFLARE_ACCOUNT_ID: COMPTE,
      CLOUDFLARE_API_TOKEN: "exemple-test",
      R2_ACCESS_KEY_ID: "acces-test",
      R2_SECRET_ACCESS_KEY: "cle-test",
    },
  };
}

const lireProjet = async (nom) => ({
  production_branch: "main",
  subdomain: `${nom}.pages.dev`,
  domains: nom === PROJETS.coquille ? ["vault.example"] : [],
  deployment_configs: {
    production: {
      r2_buckets: {
        VAULT_ARTEFACTS: {
          name: BUCKET,
          jurisdiction: "eu",
        },
      },
    },
  },
});

test("l'objet est relu avant les deux envois et la fonction accompagne seulement la coquille", async (t) => {
  const { dossier, lireTrace, environnement } = await distribution(t);
  await publierLaDistribution(
    { dossier, projets: PROJETS, bucket: BUCKET, envoyer: true, environnement },
    lireProjet,
  );
  const [lecture, application, coquille] = (await lireTrace()).trim().split("\n");
  assert.match(lecture, /^s3 s3api get-object --bucket vault-beta --key sha256\//u);
  assert.ok(application.startsWith(`pages ${dossier}/application `));
  assert.match(application, /pages deploy \. --project-name vault-app --branch main$/u);
  assert.ok(coquille.startsWith(`pages ${dossier} `));
  assert.match(coquille, /pages deploy coquille --project-name vault-shell --branch main$/u);
});

test("un objet absent, tronqué ou de même taille et d'une autre empreinte interdit les deux envois", async (t) => {
  for (const cas of [{ absence: true }, { contenuDistant: "im" }, { contenuDistant: "autre" }]) {
    const { dossier, lireTrace, environnement } = await distribution(t, cas);
    await assert.rejects(
      publierLaDistribution(
        { dossier, projets: PROJETS, bucket: BUCKET, envoyer: true, environnement },
        lireProjet,
      ),
      /Objet R2/u,
    );
    assert.match(await lireTrace(), /^s3 /u);
    assert.doesNotMatch(await lireTrace(), /^pages /mu);
  }
});

test("une liaison absente ou un autre bucket interdit même la lecture des objets", async (t) => {
  const { dossier, lireTrace, environnement } = await distribution(t);
  const options = { dossier, projets: PROJETS, bucket: BUCKET, envoyer: true, environnement };
  for (const r2_buckets of [undefined, { VAULT_ARTEFACTS: { name: "autre-bucket" } }]) {
    await assert.rejects(
      publierLaDistribution(options, async (nom) => ({
        ...(await lireProjet(nom)),
        deployment_configs: { production: { r2_buckets } },
      })),
      /VAULT_ARTEFACTS/u,
    );
  }
  assert.equal(await lireTrace(), "");
});

test("un projet qui ne sert pas l'origine de l'inventaire bloque l'envoi", async (t) => {
  const { dossier, lireTrace, environnement } = await distribution(t);
  await assert.rejects(
    publierLaDistribution(
      { dossier, projets: PROJETS, bucket: BUCKET, envoyer: true, environnement },
      async (nom) => ({ ...(await lireProjet(nom)), domains: [] }),
    ),
    /origine HTTPS/u,
  );
  assert.equal(await lireTrace(), "");
});

test("la répétition et l'absence de secrets ne déclenchent aucun appel externe", async (t) => {
  const { dossier, lireTrace, environnement } = await distribution(t);
  for (const options of [
    { envoyer: false, environnement },
    { envoyer: true, environnement: { ...environnement, R2_SECRET_ACCESS_KEY: "" } },
  ]) {
    await publierLaDistribution(
      { dossier, projets: PROJETS, bucket: BUCKET, ...options },
      assert.fail,
    );
  }
  assert.equal(await lireTrace(), "");
});
