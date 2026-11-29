// VM de test uniquement : images neuves dans un répertoire temporaire, aucun coffre monté.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { demarrerVm, pause, RACINE_DEPOT } from "./boot-reference.mjs";
import { trameDesParametres } from "../../src/vm/parametres-applicatifs.mjs";
import { creerCanalParametres } from "../../src/vm/canal-parametres.mjs";
import { lireUneLigne } from "../../src/vm/constat-de-schema.mjs";
import { empreinteInventaire } from "../../src/vm/empreinte-inventaire.mjs";
import { construireAncreMigrations } from "../../src/vm/ancre-migrations.mjs";
import { creerCanalAncreMigrations } from "../../src/vm/canal-ancre-migrations.mjs";
import { creerGardeDeMontage } from "../../src/vm/garde-de-montage.mjs";
import { createV86BufferAdapter } from "../../src/vm/v86-buffer-adapter.mjs";
import { BlockJournal } from "../../src/vm/block-journal.mjs";

const image = process.argv[2];
const scenario = process.argv[3] ?? "demarrage";
if (!/^railsbox-vault-experience:[a-z0-9][a-z0-9_.-]*$/.test(image ?? ""))
  throw new Error("Image expérimentale requise.");
if (
  ![
    "demarrage",
    "sans-autorisation",
    "migration",
    "parametres",
    "parametres-paquet",
    "ancre-parametres",
    "ancre-parametres-garde",
    "garde-ancien",
    "ancre-invalide",
  ].includes(scenario)
)
  throw new Error("Scénario inconnu.");
const avecAncre = [
  "ancre-parametres",
  "ancre-parametres-garde",
  "ancre-invalide",
  "garde-ancien",
].includes(scenario);
const avecParametres = scenario === "parametres" || scenario === "parametres-paquet" || avecAncre;
const parent = resolve(tmpdir());
const dossier = mkdtempSync(join(parent, "vault-vm-multibases-"));
if (dirname(resolve(dossier)) !== parent || !basename(dossier).startsWith("vault-vm-multibases-"))
  throw new Error("Dossier temporaire inattendu.");
const source = join(RACINE_DEPOT, "artifacts/reference-image");
const manifeste = JSON.parse(
  readFileSync(join(RACINE_DEPOT, "tools/build-reference-image/manifest.json"), "utf8"),
);
let vm;
let conteneur;
function executer(args) {
  const resultat = spawnSync("docker", args, { encoding: "utf8", timeout: 120000 });
  if (resultat.error || resultat.status !== 0)
    throw new Error(`Docker : ${resultat.error?.message ?? resultat.stderr}`);
  return resultat.stdout.trim();
}
function debugfs(...args) {
  return executer([
    "run",
    "--rm",
    "--network",
    "none",
    "-v",
    `${dossier}:/mesure`,
    "node:22",
    "debugfs",
    ...args,
  ]);
}
async function disques() {
  conteneur = executer(["create", "--platform", "linux/386", image]);
  const extraction = spawn("docker", ["export", conteneur], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const fabrication = spawn(
    "docker",
    [
      "run",
      "--rm",
      "-i",
      "-v",
      `${dossier}:/sortie`,
      "-e",
      "BLOC=4096",
      "--entrypoint",
      "/usr/local/bin/fabriquer-paquet",
      "railsbox-vault-diskbuilder:local",
      "512",
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  extraction.stdout.pipe(fabrication.stdin);
  const codes = await Promise.all(
    [extraction, fabrication].map(
      (processus) =>
        new Promise((resoudre, rejeter) => {
          processus.on("error", rejeter);
          processus.on("close", resoudre);
        }),
    ),
  );
  if (codes.some((code) => code !== 0))
    throw new Error(`Fabrication des disques échouée : ${codes.join(", ")}`);
}
try {
  await disques();
  copyFileSync(join(source, manifeste.boot.rootfs), join(dossier, manifeste.boot.rootfs));
  for (const role of ["kernel", "initrd", "bios", "vgaBios"])
    linkSync(join(source, manifeste.boot[role]), join(dossier, manifeste.boot[role]));
  const rootfs = `/mesure/${manifeste.boot.rootfs}`;
  debugfs("-R", "dump /opt/vault/env.sh /mesure/env-original.sh", rootfs);
  const environnement =
    readFileSync(join(dossier, "env-original.sh"), "utf8") +
    '\nif [ -f /run/vault-bases-experimentales.env ]; then\n  . /run/vault-bases-experimentales.env\n  export RUBYOPT="$RUBYOPT -r/opt/vault/connexions-postgresql.rb"\nfi\n';
  writeFileSync(join(dossier, "env-experience.sh"), environnement);
  const fichiers = [
    "guest-init.sh",
    "connexions-postgresql.rb",
    "constater-bases-postgresql.rb",
    "preparer-bases-experimentales.rb",
    "parametres-applicatifs.py",
    "recevoir-parametres.py",
    "lancer-avec-parametres.py",
    "ancre-migrations.py",
    "recevoir-ancre-migrations.py",
    "inventorier-bases-postgresql.rb",
    "planifier-migrations-multiples.rb",
  ].filter((nom) => scenario !== "garde-ancien" || nom !== "guest-init.sh");
  for (const nom of fichiers)
    copyFileSync(join(RACINE_DEPOT, "tools/build-reference-image/guest", nom), join(dossier, nom));
  const commandes = [
    ...(scenario === "garde-ancien" ? [] : ["rm /opt/vault/guest-init.sh"]),
    "rm /opt/vault/env.sh",
    "write /mesure/env-experience.sh /opt/vault/env.sh",
  ];
  for (const nom of fichiers) commandes.push(`write /mesure/${nom} /opt/vault/${nom}`);
  commandes.push("set_inode_field /opt/vault/guest-init.sh mode 0100755");
  writeFileSync(join(dossier, "debugfs.txt"), `${commandes.join("\n")}\n`);
  debugfs("-w", "-f", "/mesure/debugfs.txt", rootfs);
  if (scenario === "parametres") {
    writeFileSync(join(dossier, "variables.json"), '["UPKEEP_PASSWORD"]');
    debugfs(
      "-w",
      "-R",
      "write /mesure/variables.json /db/.vault-variables.json",
      "/mesure/paquet.ext4",
    );
  }
  const racine = manifeste.artifacts.find((item) => item.name === manifeste.boot.rootfs);
  racine.sha256 = createHash("sha256")
    .update(readFileSync(join(dossier, manifeste.boot.rootfs)))
    .digest("hex");
  manifeste.boot.paquet = "paquet.ext4";
  manifeste.boot.graine = "graine.ext4";
  manifeste.artifacts.push({
    name: "paquet.ext4",
    byteSize: statSync(join(dossier, "paquet.ext4")).size,
    sha256: createHash("sha256")
      .update(readFileSync(join(dossier, "paquet.ext4")))
      .digest("hex"),
  });
  let serie = "";
  const valeurJetable = avecParametres ? randomBytes(24).toString("hex") : null;
  const inventairePourAncre = avecAncre
    ? JSON.parse(
        executer([
          "run",
          "--rm",
          "--network",
          "none",
          "--entrypoint",
          "cat",
          image,
          "/app/db/.vault-inventaire.json",
        ]),
      )
    : null;
  const ancre = avecAncre
    ? construireAncreMigrations({
        manifeste: null,
        application: {
          id: "experience",
          schema: inventairePourAncre.schemas.primary,
          schemas: inventairePourAncre.schemas,
          empreinteInventaire: await empreinteInventaire(inventairePourAncre),
        },
      })
    : null;
  if (scenario === "ancre-invalide") {
    ancre.empreinteInventaire = "0".repeat(64);
    ancre.empreinteCible = "0".repeat(64);
  }
  const garde = ["ancre-parametres-garde", "garde-ancien"].includes(scenario)
    ? creerGardeDeMontage()
    : null;
  const fatales = [];
  let ecritures = 0;
  let adaptateurDonnees = null;
  let disqueAvant = null;
  let empreinteAvant = null;
  if (garde !== null) {
    const disque = readFileSync(join(dossier, "graine.ext4"));
    if (scenario === "garde-ancien") {
      disqueAvant = disque;
      empreinteAvant = createHash("sha256").update(disque).digest("hex");
    }
    adaptateurDonnees = createV86BufferAdapter({
      gardeDeMontage: garde,
      onFatal: (erreur) => {
        fatales.push(erreur);
        console.error(`Garde du disque : ${erreur.code}`);
      },
      backend: {
        journal: new BlockJournal(),
        size: () => disque.byteLength,
        read: async (offset, taille) => new Uint8Array(disque.subarray(offset, offset + taille)),
        write: async (offset, octets) => {
          disque.set(octets, offset);
          ecritures += 1;
        },
        flush: async () => {},
      },
    });
  }
  const canalAncre = avecAncre
    ? creerCanalAncreMigrations({
        ancre,
        envoyer: (trame) => vm.emulateur.serial0_send(trame),
        surAccord: () => garde?.autoriser(),
      })
    : null;
  let saisies = 0;
  const canal =
    valeurJetable === null
      ? null
      : creerCanalParametres({
          autorises: ["UPKEEP_PASSWORD"],
          obtenirValeurs: async () => {
            saisies += 1;
            return { UPKEEP_PASSWORD: valeurJetable };
          },
          envoyer: (trame) => vm.emulateur.serial0_send(trame),
        });
  vm = await demarrerVm({
    manifeste,
    dossierArtefacts: dossier,
    adaptateurDonnees,
    cmdlineEnPlus:
      scenario === "sans-autorisation"
        ? ""
        : `vault.experience-multibases=1${scenario === "migration" ? " vault.migrer=1" : ""}${avecParametres ? " vault.experience-parametres=1" : ""}${avecAncre ? " vault.experience-ancre=1" : ""}`,
    surSerie: (texte) => {
      const fragment = canal === null ? texte : canal.filtrer(texte);
      canalAncre?.ingerer(fragment);
      serie += fragment;
    },
  });
  const debut = Date.now();
  if (scenario === "garde-ancien") {
    while (fatales.length === 0 && Date.now() - debut < 600000) await pause(1000);
    if (
      fatales.length === 0 ||
      ecritures !== 0 ||
      serie.includes("[init] lancement de l'application")
    )
      throw new Error("La garde n'a pas arrêté le runtime antérieur avant toute écriture.");
    if (createHash("sha256").update(disqueAvant).digest("hex") !== empreinteAvant)
      throw new Error("Le disque a changé malgré le refus.");
    console.log("Ancien runtime arrêté : disque inchangé, aucune écriture acquittée.");
  } else if (scenario !== "demarrage" && !avecParametres) {
    while (!serie.includes("[init] pont serie actif") && Date.now() - debut < 600000)
      await pause(1000);
    const refus =
      scenario === "migration"
        ? "[schema] REFUS migration-non-autorisee"
        : "[schema] REFUS divergent";
    if (!serie.includes(refus) || serie.includes("[init] lancement de l'application"))
      throw new Error(`Refus attendu absent : ${serie.slice(-2000)}`);
    console.log(`VM expérimentale : ${scenario} refusé avant le lancement de Rails.`);
  } else {
    if (avecParametres) {
      let minuterie;
      try {
        await Promise.race([
          Promise.all([canal.resultat, canalAncre?.resultat ?? null]),
          new Promise((_, rejeter) => {
            minuterie = setTimeout(
              () => rejeter(new Error("Délai de transmission dépassé.")),
              600000,
            );
          }),
        ]);
      } finally {
        clearTimeout(minuterie);
      }
    }
    if (scenario === "ancre-invalide") {
      while (!serie.includes("[init] pont serie actif") && Date.now() - debut < 600000)
        await pause(1000);
      if (
        !serie.includes("[schema] REFUS divergent : ancre ou inventaire incohérent") ||
        serie.includes("[init] lancement de l'application")
      )
        throw new Error(`Ancre incorrecte non refusée : ${serie.slice(-2000)}`);
      console.log("VM expérimentale : ancre incorrecte refusée avant Rails.");
    } else {
      while (!serie.includes("[init] lancement de l'application") && Date.now() - debut < 600000) {
        if (serie.includes("[schema] REFUS"))
          throw new Error(`Refus guest : ${serie.slice(-2000)}`);
        await pause(1000);
      }
      if (!serie.includes("[init] lancement de l'application"))
        throw new Error(`Démarrage absent : ${serie.slice(-2000)}`);
      if (!serie.includes("[schema] bases ")) throw new Error("Constat multi-bases absent.");
      if (garde !== null && (fatales.length !== 0 || ecritures === 0))
        throw new Error(
          "La garde du disque a refusé le guest reconnu ou aucune écriture n'a eu lieu.",
        );
      if (avecAncre && !serie.includes("[init] ancre expérimentale vérifiée"))
        throw new Error("Ancre non vérifiée par le guest.");
      const inventaire = JSON.parse(
        executer([
          "run",
          "--rm",
          "--network",
          "none",
          "--entrypoint",
          "cat",
          image,
          "/app/db/.vault-inventaire.json",
        ]),
      );
      let constat = null;
      for (const ligne of serie.split(/\r?\n/)) {
        const lu = lireUneLigne(constat, ligne);
        if (lu.refus !== null) throw new Error(`Constat du guest refusé : ${lu.refus}.`);
        constat = lu.constat;
      }
      if (constat?.empreinteInventaire !== (await empreinteInventaire(inventaire)))
        throw new Error("Empreinte constatée du guest incohérente.");
      let reponse;
      while (!reponse && Date.now() - debut < 600000) {
        try {
          reponse = await vm.requete("GET", "/", { delaiMs: 5000 });
        } catch {
          await pause(2000);
        }
      }
      if (!reponse) throw new Error(`Application injoignable : ${serie.slice(-2000)}`);
      if (reponse.statut >= 500) throw new Error(`Rails répond HTTP ${reponse.statut}.`);
      if (avecParametres) {
        const entetes = [
          ["Accept", "text/html"],
          ["X-Forwarded-Proto", "https"],
        ];
        const formulaire = await vm.requete("GET", "/session/new", { entetes });
        const html = new TextDecoder().decode(formulaire.corps);
        const jeton = html.match(/name="authenticity_token" value="([^"]+)"/)?.[1];
        if (formulaire.statut !== 200 || !jeton)
          throw new Error("Formulaire de connexion inaccessible.");
        const cookies = formulaire.entetesRepetees
          .filter(([nom]) => nom === "set-cookie")
          .map(([, valeur]) => valeur.split(";")[0]);
        const connexion = await vm.requete("POST", "/session", {
          entetes: [
            ...entetes,
            ["Content-Type", "application/x-www-form-urlencoded"],
            ["Cookie", cookies.join("; ")],
          ],
          corps: new TextEncoder().encode(
            new URLSearchParams({ authenticity_token: jeton, password: valeurJetable }).toString(),
          ),
        });
        if (![302, 303].includes(connexion.statut))
          throw new Error(`Connexion échouée : HTTP ${connexion.statut}.`);
        const session = connexion.entetesRepetees
          .filter(([nom]) => nom === "set-cookie")
          .map(([, valeur]) => valeur.split(";")[0]);
        const accueil = await vm.requete("GET", "/", {
          entetes: [...entetes, ["Cookie", session.join("; ")]],
        });
        if (accueil.statut !== 200 || !new TextDecoder().decode(accueil.corps).includes("Areas"))
          throw new Error(`Tableau de bord inaccessible : HTTP ${accueil.statut}.`);
        if (saisies !== 1) throw new Error("Nombre inattendu de demandes de saisie.");
        if (
          serie.includes(valeurJetable) ||
          serie.includes(
            trameDesParametres({ UPKEEP_PASSWORD: valeurJetable }, ["UPKEEP_PASSWORD"]).trim(),
          )
        )
          throw new Error("Écho inattendu sur le port série.");
        console.log(
          "Connexion et tableau de bord Upkeep vérifiés avec le paramètre transmis avant Rails.",
        );
      }
      console.log(
        `VM expérimentale : bases vérifiées, réponse HTTP ${reponse.statut} en ${((Date.now() - debut) / 1000).toFixed(1)} s.`,
      );
    }
  }
} finally {
  await vm?.arreter();
  if (conteneur) spawnSync("docker", ["rm", "-f", conteneur], { stdio: "ignore" });
  rmSync(dossier, { recursive: true, force: true });
}
