// Banc spécifique de validation d'Upkeep récent : mot de passe jetable, image et graine copiées.
// Ce n'est PAS un mécanisme de configuration pour le produit ou les paquets publiés.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { demarrerVm, pause, RACINE_DEPOT } from "./boot-reference.mjs";

const paquetDir = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Indiquer le dossier du paquet Upkeep.");
const paquet = JSON.parse(readFileSync(join(paquetDir, "paquet.json"), "utf8"));
if (paquet.application.id !== "upkeep") throw new Error("Ce banc attend le paquet Upkeep.");
const manifeste = JSON.parse(
  readFileSync(join(RACINE_DEPOT, "tools/build-reference-image/manifest.json"), "utf8"),
);
const parent = resolve(tmpdir());
const dossier = mkdtempSync(join(parent, "vault-auth-upkeep-"));
if (dirname(resolve(dossier)) !== parent || !basename(dossier).startsWith("vault-auth-upkeep-")) {
  throw new Error("Dossier temporaire inattendu.");
}
function docker(...args) {
  const resultat = spawnSync(
    "docker",
    ["run", "--rm", "--network", "none", "-v", `${dossier}:/mesure`, "node:22", ...args],
    { encoding: "utf8", timeout: 120000 },
  );
  if (resultat.error || resultat.status !== 0)
    throw new Error("Impossible de préparer l'image de test.");
}

async function verifierParLeRelais(vm, valeur) {
  registerHooks({
    resolve(specifier, contexte, suivant) {
      return suivant(
        specifier.startsWith("/src/")
          ? pathToFileURL(join(RACINE_DEPOT, specifier.slice(1))).href
          : specifier,
        contexte,
      );
    },
  });
  const { brancherLeRelaisDuWorker } = await import("../../public/relais-du-worker.mjs");
  const { TYPES_RELAIS, enveloppeDeMessage } =
    await import("../../src/coquille/contrat-de-messages.mjs");
  let ecoute;
  const attentes = new Map();
  const port = {
    addEventListener(_type, fonction) {
      ecoute = fonction;
    },
    start() {},
    postMessage(message) {
      attentes.get(message.correlation)?.(message);
    },
  };
  brancherLeRelaisDuWorker({
    port,
    sessionCourante: () => ({
      requeteHttp: (methode, chemin, options) =>
        vm.requete(methode, chemin, { entetes: options.headers, corps: options.body }),
    }),
  });
  let sequence = 0;
  const demander = (methode, chemin, corps = null) =>
    new Promise((resoudre, rejeter) => {
      const correlation = `test-${++sequence}`;
      const limite = setTimeout(() => rejeter(new Error("Délai dépassé sur le relais.")), 120000);
      attentes.set(correlation, (reponse) => {
        clearTimeout(limite);
        attentes.delete(correlation);
        resoudre(reponse);
      });
      ecoute({
        data: enveloppeDeMessage(TYPES_RELAIS.requete, {
          correlation,
          methode,
          chemin,
          entetes: {
            Accept: "text/html",
            ...(corps ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
            "X-Forwarded-Proto": "http",
          },
          corps: corps ? Buffer.from(corps).toString("base64") : null,
        }),
        ports: [],
      });
    });
  const formulaire = await demander("GET", "/session/new");
  if (formulaire.statut !== 200)
    throw new Error(`Formulaire relayé : HTTP ${formulaire.statut ?? "refus"}.`);
  const jeton = Buffer.from(formulaire.corps, "base64")
    .toString("utf8")
    .match(/name="authenticity_token" value="([^"]+)"/)?.[1];
  if (!jeton) throw new Error("Jeton du formulaire relayé absent.");
  const connexion = await demander(
    "POST",
    "/session",
    new URLSearchParams({ authenticity_token: jeton, password: valeur }).toString(),
  );
  if (![302, 303].includes(connexion.statut))
    throw new Error(`Connexion relayée : HTTP ${connexion.statut ?? "refus"}.`);
  if (Object.keys(connexion.entetes ?? {}).some((nom) => nom.toLowerCase() === "set-cookie"))
    throw new Error("Le cookie a franchi la frontière applicative.");
  const accueil = await demander("GET", "/");
  if (
    accueil.statut !== 200 ||
    !Buffer.from(accueil.corps, "base64").toString("utf8").includes("Areas")
  )
    throw new Error(`Accueil relayé après connexion : HTTP ${accueil.statut ?? "refus"}.`);
  console.log(
    "Connexion et tableau de bord vérifiés par le relais réel, cookie conservé côté coffre.",
  );
}
const valeurJetable = randomBytes(24).toString("hex");
let vm;
try {
  const source = join(RACINE_DEPOT, "artifacts/reference-image");
  copyFileSync(join(source, manifeste.boot.rootfs), join(dossier, manifeste.boot.rootfs));
  copyFileSync(join(paquetDir, paquet.graine.name), join(dossier, paquet.graine.name));
  for (const role of ["kernel", "initrd", "bios", "vgaBios"])
    linkSync(join(source, manifeste.boot[role]), join(dossier, manifeste.boot[role]));
  linkSync(join(paquetDir, paquet.image.name), join(dossier, paquet.image.name));
  const image = `/mesure/${manifeste.boot.rootfs}`;
  docker("debugfs", "-R", "dump /opt/vault/guest-init.sh /mesure/init-original.sh", image);
  let init = readFileSync(join(dossier, "init-original.sh"), "utf8");
  const aiguille = "export SECRET_KEY_BASE";
  if (init.split(aiguille).length !== 2) throw new Error("Point d'instrumentation introuvable.");
  init = init.replace(aiguille, `${aiguille}\nexport UPKEEP_PASSWORD=${valeurJetable}`);
  if (process.env.VAULT_TEST_SCHEMAS_SECONDAIRES === "1") {
    const avantRails = 'if [ "$postgresql_refuse" = oui ]; then';
    if (init.split(avantRails).length !== 2)
      throw new Error("Point de test des schémas introuvable.");
    init = init.replace(
      avantRails,
      `if [ "$postgresql_refuse" = non ]; then
  echo "[preuve] chargement des schemas secondaires de test"
  if ( cd /app && . /opt/vault/env.sh && DISABLE_DATABASE_ENVIRONMENT_CHECK=1 bundle exec ruby bin/rails db:schema:load:cache db:schema:load:queue ) >> /var/log/puma.log 2>&1; then
    echo "[preuve] schemas secondaires charges"
  else
    echo "[preuve] echec des schemas secondaires"
  fi
fi
${avantRails}`,
    );
  }
  writeFileSync(join(dossier, "init-test.sh"), init);
  writeFileSync(
    join(dossier, "debugfs.txt"),
    "rm /opt/vault/guest-init.sh\nwrite /mesure/init-test.sh /opt/vault/guest-init.sh\nset_inode_field /opt/vault/guest-init.sh mode 0100755\n",
  );
  docker("debugfs", "-w", "-f", "/mesure/debugfs.txt", image);
  manifeste.artifacts.find((item) => item.name === manifeste.boot.rootfs).sha256 = createHash(
    "sha256",
  )
    .update(readFileSync(join(dossier, manifeste.boot.rootfs)))
    .digest("hex");
  manifeste.boot.paquet = paquet.image.name;
  manifeste.boot.graine = paquet.graine.name;
  manifeste.artifacts.push({
    name: paquet.image.name,
    byteSize: paquet.image.byteSize,
    sha256: paquet.image.sha256,
  });
  console.log("Démarrage du paquet Upkeep récent sur un disque de test…");
  const journal = [];
  let fragmentSerie = "";
  vm = await demarrerVm({
    manifeste,
    dossierArtefacts: dossier,
    surJournal: (ligne) => journal.push(ligne),
    surSerie: (fragment) => {
      fragmentSerie += fragment;
      if (fragmentSerie.endsWith("\n")) {
        if (fragmentSerie.includes("[preuve]")) console.log(fragmentSerie.trim());
        fragmentSerie = "";
      }
    },
  });
  const enTetes = [
    ["Accept", "text/html"],
    ["User-Agent", "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36"],
    ...(process.env.VAULT_TEST_PROTO_HTTPS === "1" ? [["X-Forwarded-Proto", "https"]] : []),
  ];
  let formulaire;
  const limite = Date.now() + 600000;
  while (Date.now() < limite) {
    try {
      formulaire = await vm.requete("GET", "/session/new", { entetes: enTetes, delaiMs: 5000 });
      break;
    } catch {
      await pause(2000);
    }
  }
  if (formulaire?.statut !== 200)
    throw new Error(
      `La page de connexion ne répond pas : HTTP ${formulaire?.statut ?? "aucune réponse"}.`,
    );
  const html = new TextDecoder().decode(formulaire.corps);
  const jeton = html.match(/name="authenticity_token" value="([^"]+)"/)?.[1];
  if (!jeton) throw new Error("Jeton de formulaire introuvable.");
  const cookies = formulaire.entetesRepetees
    .filter(([nom]) => nom === "set-cookie")
    .map(([, valeur]) => valeur.split(";")[0]);
  const corps = new URLSearchParams({ authenticity_token: jeton, password: valeurJetable });
  const connexion = await vm.requete("POST", "/session", {
    entetes: [
      ...enTetes,
      ["Content-Type", "application/x-www-form-urlencoded"],
      ["Cookie", cookies.join("; ")],
    ],
    corps: new TextEncoder().encode(corps.toString()),
  });
  if (connexion.statut !== 302 && connexion.statut !== 303) {
    await pause(2500);
    const texte = journal.join("\n");
    const erreurs = [
      ...new Set(
        texte.match(/\b(?:[A-Z]\w*::)*[A-Z]\w*(?:Error|Exception|Invalid)\b|\bPG::[A-Za-z]+/g) ??
          [],
      ),
    ];
    const tables = [
      ...new Set(
        [...texte.matchAll(/relation ["']([a-z_][a-z_0-9]*)["'] does not exist/gi)].map(
          (match) => match[1],
        ),
      ),
    ];
    throw new Error(
      `La connexion a échoué : HTTP ${connexion.statut}. ${erreurs.join(" | ")}${tables.length ? ` ; tables absentes : ${tables.join(", ")}` : ""}`,
    );
  }
  const connexionCookies = connexion.entetesRepetees
    .filter(([nom]) => nom === "set-cookie")
    .map(([, valeur]) => valeur.split(";")[0]);
  if (!connexionCookies.some((cookie) => cookie.startsWith("upkeep_authentication=")))
    throw new Error(
      `Cookie d'authentification absent (HTTP ${connexion.statut}, redirection : ${connexion.entetes.location ?? "absente"}, noms des cookies : ${connexionCookies.map((cookie) => cookie.split("=")[0]).join(", ") || "aucun"}).`,
    );
  const tableau = await vm.requete("GET", "/", {
    entetes: [...enTetes, ["Cookie", connexionCookies.join("; ")]],
  });
  if (tableau.statut !== 200 || !new TextDecoder().decode(tableau.corps).includes("Areas"))
    throw new Error(`Tableau de bord inaccessible : HTTP ${tableau.statut}.`);
  console.log("Connexion réussie et tableau de bord Upkeep accessible avec une valeur jetable.");
  if (process.env.VAULT_TEST_RELAIS === "1") await verifierParLeRelais(vm, valeurJetable);
} finally {
  await vm?.arreter();
  rmSync(dossier, { recursive: true, force: true });
}
