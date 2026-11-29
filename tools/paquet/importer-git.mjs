// Exécuté dans un processus séparé par l'interface locale.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { clonerLeDepot } from "./source-git.mjs";
import { examinerLaSource, fabriquerLePaquet } from "./fabriquer-paquet.mjs";
import {
  connexionsDeProduction,
  connexionsPartagentDatabaseUrl,
  optionsDesConnexionsDeProduction,
} from "./base-de-donnees.mjs";
import {
  detecterParametres,
  referencesDeSecrets,
  variablesSansDefaut,
} from "./variables-sensibles.mjs";
import { detecterBasesSecondaires } from "./detection-multibases.mjs";
import { assemblerDistributionPaquet } from "./assembler-distribution-multibases.mjs";
import { fichiersAvecRessourcesDistantes } from "./ressources-distantes.mjs";

async function fabriquerRuntime(dossier) {
  const script = fileURLToPath(new URL("../vm/fabriquer-runtime-isole.mjs", import.meta.url));
  const enfant = spawn(process.execPath, [script, dossier], {
    stdio: "inherit",
    windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    enfant.once("error", reject);
    enfant.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Fabrication du runtime interrompue (${signal ?? code}).`));
    });
  });
}

/** Vérifie le moteur Docker avant de lancer les constructions. */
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

/** Refuse les connexions dont le schéma n'est pas préparé de façon sûre. */
export function verifierLesConnexionsPostgresql(source, database) {
  const connexions = connexionsDeProduction(database);
  const secondaires = connexions.filter((nom) => nom !== "primary");
  if (secondaires.length === 0) return;
  if (!connexionsPartagentDatabaseUrl(database)) {
    throw new Error(
      `La configuration PostgreSQL déclare des connexions nommées (${connexions.join(", ")}). Le coffre ne configure actuellement que la connexion principale ; la fabrication ne peut pas toutes les préparer correctement.`,
    );
  }
  const schemas = secondaires.filter(
    (nom) =>
      existsSync(join(source, "db", `${nom}_schema.rb`)) ||
      existsSync(join(source, "db", `${nom}_migrate`)),
  );
  const cheminDeclare = /^\s*(?:migrations_paths|schema_dump)\s*:/m.test(database);
  if (schemas.length > 0 || cheminDeclare) {
    const noms = schemas.length > 0 ? schemas : secondaires;
    throw new Error(
      `Les connexions PostgreSQL ${noms.join(", ")} partagent la base principale mais possèdent un schéma séparé ou un chemin de migrations dédié. La fabrication ne sait pas encore préparer ces schémas ensemble sans risque ; elle s'arrête pour éviter un paquet incomplet.`,
    );
  }
}

/** Refuse une migration SQLite secondaire que le manifeste actuel ne peut pas suivre. */
export function verifierLesConnexionsSqlite(source, database) {
  const secondaires = optionsDesConnexionsDeProduction(database, [
    "migrations_paths",
    "schema_dump",
  ]).filter(({ nom }) => nom !== "primary");
  if (secondaires.length === 0) return;
  const chemins = secondaires.flatMap(({ nom }) => [`db/${nom}_schema.rb`, `db/${nom}_migrate`]);
  for (const { options } of secondaires) {
    for (const [cle, valeur] of Object.entries(options)) {
      if (valeur === null || (cle === "schema_dump" && valeur === "false")) continue;
      if (!/^(?:db\/)?[A-Za-z0-9_/-]+(?:\.rb)?$/.test(valeur) || valeur.split("/").includes("..")) {
        throw new Error(
          "Le chemin de schéma ou de migrations SQLite secondaires ne peut pas être vérifié automatiquement.",
        );
      }
      chemins.push(valeur);
      if (cle === "schema_dump" && !valeur.startsWith("db/")) chemins.push(`db/${valeur}`);
    }
    if (options.migrations_paths === null) chemins.push("db/migrate");
  }
  if (chemins.some((chemin) => existsSync(join(source, chemin)))) {
    throw new Error(
      "L'application possède des schémas ou migrations SQLite secondaires. Le coffre ne sait pas encore suivre leurs versions séparément ; la fabrication s'arrête pour éviter une mise à jour incomplète.",
    );
  }
}

export async function importerDepuisGit(
  url,
  { experimentalMultibases = false, assemblerDistribution = false } = {},
) {
  if (assemblerDistribution && !process.env.VAULT_PAQUET_SORTIE)
    throw new Error("L'assemblage exige un dossier de sortie isolé.");
  if (assemblerDistribution) {
    for (const nom of ["runtime", "distribution"]) {
      const chemin = join(resolve(process.env.VAULT_PAQUET_SORTIE), nom);
      let present = false;
      try {
        lstatSync(chemin);
        present = true;
      } catch (erreur) {
        if (erreur.code !== "ENOENT") throw erreur;
      }
      if (present)
        throw new Error(`Le dossier ${chemin} existe déjà : choisissez une nouvelle sortie.`);
    }
  }
  console.log("Clonage du dépôt…");
  const depot = clonerLeDepot(url);
  try {
    console.log(`Dépôt : ${depot.id} ; version : ${depot.version} ; commit : ${depot.commit}`);
    if (depot.tag !== null && !depot.tagSurCommit) {
      console.log(
        `Attention : le dernier tag ${depot.tag} ne correspond pas au commit courant. Le paquet contient le commit courant mais porte la version issue du tag ; créez un nouveau tag pour distinguer cette version.`,
      );
    }
    console.log("Vérification de Ruby, de la base, des assets et des fichiers…");
    for (const avertissement of verifierLesAssets(depot.source)) console.log(avertissement);
    const identite = examinerLaSource(depot.source, depot);
    const ressourcesDistantes = fichiersAvecRessourcesDistantes({
      source: depot.source,
      fichiers: identite.fichiers,
    });
    if (ressourcesDistantes.length > 0) {
      const liste = ressourcesDistantes
        .slice(0, 20)
        .map((fichier) => JSON.stringify(fichier))
        .join(", ");
      const suite =
        ressourcesDistantes.length > 20 ? ` et ${ressourcesDistantes.length - 20} autre(s)` : "";
      console.log(
        `Attention : des ressources chargées depuis une autre adresse apparaissent dans ${liste}${suite}. Elles peuvent être bloquées par le coffre ; intégrez-les à l'application si elles sont nécessaires. Cette recherche ne détecte pas toutes les adresses construites dynamiquement.`,
      );
    }
    const database = readFileSync(join(depot.source, "config/database.yml"), "utf8");
    const basesSecondaires =
      experimentalMultibases && identite.base === "postgresql"
        ? detecterBasesSecondaires(database)
        : [];
    const experience = experimentalMultibases && basesSecondaires.length > 0;
    const configures = experience
      ? detecterParametres({
          source: depot.source,
          fichiers: identite.fichiers,
          base: identite.base,
        })
          .filter((candidat) => candidat.prisEnCharge)
          .map((candidat) => candidat.nom)
      : [];
    const references = referencesDeSecrets({ source: depot.source, fichiers: identite.fichiers });
    if (references.length > 0) {
      console.log(
        "Attention : l'application référence des variables pouvant contenir des secrets : " +
          references.map(({ nom, fichiers }) => `${nom} (${fichiers.join(", ")})`).join(" ; ") +
          (experience && configures.length > 0
            ? `. Les noms ${configures.join(", ")} seront proposés à la saisie au démarrage expérimental ; les autres ne sont pas fournis. L'analyse ne prouve pas qu'ils sont nécessaires. Ne placez pas de secret dans le paquet public.`
            : ". Le coffre ne fournit pas leurs valeurs. Si elles sont nécessaires, des fonctions peuvent rester inaccessibles ; vérifiez leur usage avant publication. Ne placez pas de secret dans le paquet public."),
      );
    }
    const variables = variablesSansDefaut({
      source: depot.source,
      fichiers: identite.fichiers,
      base: identite.base,
    }).filter(({ nom }) => !configures.includes(nom));
    if (variables.length > 0) {
      console.log(
        "Attention : le code lit sans valeur par défaut des variables qui ne figurent pas dans les réglages explicites du coffre : " +
          variables.map(({ nom, fichiers }) => `${nom} (${fichiers.join(", ")})`).join(" ; ") +
          ". Si ce code est exécuté, l'application peut s'arrêter. Vérifiez leur utilisation ; l'analyse ne détermine pas si elles sont nécessaires en production.",
      );
    }
    if (identite.base === "postgresql") {
      if (!experience) verifierLesConnexionsPostgresql(depot.source, database);
    } else if (identite.base === "sqlite3") verifierLesConnexionsSqlite(depot.source, database);
    console.log("Vérification de Docker…");
    verifierDocker();
    console.log(
      `Contrôles réussis : base ${identite.base}, schéma ${identite.schema}. Fabrication en cours…`,
    );
    if (experience)
      console.log(
        assemblerDistribution
          ? "Attention : la distribution multi-bases nécessite le lecteur compatible et ne prend pas encore en charge les mises à jour."
          : "Attention : paquet multi-bases expérimental, pas encore installable par le parcours normal.",
      );
    const paquet = await fabriquerLePaquet(
      ["--source", depot.source, "--id", depot.id, "--version", depot.version],
      { experimentalMultibases: experience },
    );
    if (assemblerDistribution) {
      const sortie = resolve(process.env.VAULT_PAQUET_SORTIE);
      const dossierRuntime = join(sortie, "runtime");
      const distribution = join(sortie, "distribution");
      console.log("Construction du runtime et assemblage de la distribution…");
      await fabriquerRuntime(dossierRuntime);
      await assemblerDistributionPaquet({
        dossierPaquet: sortie,
        dossierRuntime,
        sortie: distribution,
        multibases: experience,
      });
      console.log(`Distribution assemblée : ${distribution}`);
    }
    return paquet;
  } finally {
    depot.nettoyer();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const distributionDepuisInterface = process.argv[3] === "--distribution-multibases";
  importerDepuisGit(process.argv[2], {
    experimentalMultibases:
      distributionDepuisInterface || process.env.VAULT_BANC_IMPORT_MULTIBASES === "1",
    assemblerDistribution:
      distributionDepuisInterface || process.env.VAULT_BANC_DISTRIBUTION === "1",
  }).catch((erreur) => {
    console.error(`Impossible de fabriquer le paquet : ${erreur.message}`);
    process.exitCode = 1;
  });
}
