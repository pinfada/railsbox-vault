#!/usr/bin/env node
// Prépare une publication vérifiée pour Pages + R2, hors de tout compte Cloudflare.
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { formeDuDescripteur } from "../src/coquille/descripteur-applicatif.mjs";
import { CHEMIN_DU_VIDAGE } from "../src/coquille/contrat-du-vidage.mjs";
import { CHEMIN_DU_COURTIER } from "../src/coquille/relais-http.mjs";
import {
  analyserHeaders,
  enTetesPour,
  FICHIER_HEADERS,
  rendreHeadersPourPages,
} from "./publier-en-tetes.mjs";
import { CHEMIN_DU_DESCRIPTEUR, fichiersDeLImage } from "./publier-image.mjs";
import { comparer, empreinte, FICHIER_INVENTAIRE, relever } from "./publier-inventaire.mjs";
import { mesurerLesLimites, profilNomme } from "./publier-limites-hebergeur.mjs";

const PROFIL = profilNomme("cloudflare-pages");
const FICHIER_ROUTES = "_routes.json";
const FICHIER_REDIRECTIONS = "_redirects";
// Une réécriture interne évite le 308 de Pages : le Worker repère le courtier sous son URL .html.
const REDIRECTIONS_APPLICATION = [CHEMIN_DU_COURTIER, CHEMIN_DU_VIDAGE]
  .map((chemin) => `${chemin} ${chemin.replace(/\.html$/u, "")} 200\n`)
  .join("");
const MAX_ROUTES = 100;
const MAX_CARACTERES_PAR_ROUTE = 100;
const ROUTE_DISTRIBUTIONS = "/distributions/github.com/*";
const ARTEFACT = /^artifacts\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)+[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PUBLIEUR = fileURLToPath(new URL("./publier.mjs", import.meta.url));
const MODELE_DE_ROUTE = new URL("./pages-r2-route.mjs", import.meta.url);
const MODELE_DE_ROUTE_DISTRIBUTIONS = new URL("./pages-distributions-route.mjs", import.meta.url);
const json = (valeur) => `${JSON.stringify(valeur, null, 2)}\n`;

async function lireArbre(racine, nom) {
  execFileSync(process.execPath, [PUBLIEUR, "--verifier", racine], { stdio: "inherit" });
  const inventaire = JSON.parse(await readFile(join(racine, FICHIER_INVENTAIRE), "utf8"));
  if (inventaire.arbre !== nom || inventaire.complet !== true || inventaire.banc !== false) {
    throw new Error(`L'arbre ${nom} doit être une publication complète hors banc.`);
  }
  const configurationPages = inventaire.fichiers.find(
    ({ chemin }) => chemin === FICHIER_ROUTES || chemin === FICHIER_REDIRECTIONS,
  );
  if (configurationPages) {
    throw new Error(`L'arbre ${nom} porte déjà ${configurationPages.chemin}.`);
  }
  return inventaire;
}

async function planifierLesObjets(coquille, inventaire, regles) {
  const descripteur = JSON.parse(await readFile(join(coquille, CHEMIN_DU_DESCRIPTEUR), "utf8"));
  const forme = formeDuDescripteur(descripteur, { autoriserParametres: true });
  if (!forme.valide) throw new Error(`Descripteur refusé : ${forme.motif}`);
  const declares = new Map(
    fichiersDeLImage(descripteur).map(({ nom, octets }) => [
      `${descripteur.prefixeDesArtefacts.slice(1)}${nom}`,
      octets,
    ]),
  );
  const mesures = new Map(inventaire.fichiers.map(({ chemin, octets }) => [chemin, octets]));
  for (const [chemin, octets] of declares) {
    if (mesures.get(chemin) !== octets) {
      throw new Error(`Artefact absent ou de taille incorrecte dans l'inventaire : ${chemin}.`);
    }
  }
  const objets = {};
  for (const { chemin, octets, sha256 } of inventaire.fichiers) {
    if (octets <= PROFIL.octetsParFichier) continue;
    if (!ARTEFACT.test(chemin) || declares.get(chemin) !== octets) {
      throw new Error(`Fichier hors limite Pages sans artefact déclaré : ${chemin}.`);
    }
    const url = `/${chemin}`;
    if (url.length > MAX_CARACTERES_PAR_ROUTE) {
      throw new Error(`Route trop longue pour Cloudflare Pages : ${url}.`);
    }
    objets[url] = { cle: `sha256/${sha256}`, octets, sha256, enTetes: enTetesPour(regles, url) };
  }
  if (Object.keys(objets).length + 1 > MAX_ROUTES) {
    throw new Error(`Le nombre de routes Pages dépasse la limite de ${MAX_ROUTES}.`);
  }
  return objets;
}

async function copierFichier(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
}

async function copierArbre(source, destination, inventaire, objets = {}) {
  // Seuls les fichiers vérifiés de l'inventaire sont copiés : les fichiers spéciaux sont exclus.
  for (const { chemin } of inventaire.fichiers) {
    if (Object.hasOwn(objets, `/${chemin}`)) continue;
    await copierFichier(join(source, chemin), join(destination, chemin));
  }
  await copierFichier(join(source, FICHIER_INVENTAIRE), join(destination, FICHIER_INVENTAIRE));
}

export async function ecrireLaDistribution(source, sortie, inventaires, objets) {
  const [coquille, application] = inventaires;
  await copierArbre(join(source, "coquille"), join(sortie, "coquille"), coquille, objets);
  await copierArbre(join(source, "application"), join(sortie, "application"), application);
  await writeFile(join(sortie, "application", FICHIER_REDIRECTIONS), REDIRECTIONS_APPLICATION);

  const routes = Object.keys(objets);
  for (const [url, { cle }] of Object.entries(objets)) {
    await copierFichier(join(source, "coquille", url), join(sortie, "r2", cle));
  }
  await writeFile(
    join(sortie, "coquille", FICHIER_ROUTES),
    json({ version: 1, include: [...routes, ROUTE_DISTRIBUTIONS], exclude: [] }),
  );
  const fonctionsDistributions = join(sortie, "functions", "distributions");
  await mkdir(fonctionsDistributions, { recursive: true });
  const modeleDistributions = await readFile(MODELE_DE_ROUTE_DISTRIBUTIONS, "utf8");
  await writeFile(
    join(fonctionsDistributions, "[[chemin]].js"),
    `${modeleDistributions}\nexport const onRequest = routeDesDistributions();\n`,
  );
  if (routes.length > 0) {
    const fonctions = join(sortie, "functions", "artifacts");
    await mkdir(fonctions, { recursive: true });
    const modele = await readFile(MODELE_DE_ROUTE, "utf8");
    await writeFile(
      join(fonctions, "[[chemin]].js"),
      `${modele}\nexport const onRequest = routeDesArtefactsR2(${JSON.stringify(objets)});\n`,
    );
  }
  await writeFile(
    join(sortie, "r2.json"),
    json({
      racineCoquille: coquille.empreinteDeRacine,
      racineApplication: application.empreinteDeRacine,
      origineCoquille: coquille.origine,
      origineApplication: application.origine,
      objets: Object.fromEntries(
        Object.entries(objets).map(([url, { cle, octets, sha256 }]) => [
          url,
          { cle, octets, sha256 },
        ]),
      ),
    }),
  );
}

async function verifierLaDistribution(sortie, inventaires, objets, entetesCoquille) {
  const objetsLus = new Map(
    Object.keys(objets).length > 0
      ? (await relever(join(sortie, "r2"), [])).map((entree) => [entree.chemin, entree])
      : [],
  );
  for (const inventaire of inventaires) {
    const dossier = join(sortie, inventaire.arbre);
    const fichiers = await relever(dossier, []);
    const headers = await readFile(join(dossier, FICHIER_HEADERS), "utf8");
    const { depassements } = mesurerLesLimites({ fichiers, headers, profil: PROFIL });
    if (depassements.length > 0) {
      throw new Error(`Limites Cloudflare Pages : ${JSON.stringify(depassements)}`);
    }
    if (inventaire.arbre === "application") {
      const redirections = await readFile(join(dossier, FICHIER_REDIRECTIONS), "utf8");
      if (redirections !== REDIRECTIONS_APPLICATION) {
        throw new Error("La réécriture du courtier Pages diffère de la règle attendue.");
      }
    }
    const serves = fichiers
      .filter(({ chemin }) => chemin !== FICHIER_INVENTAIRE && chemin !== FICHIER_ROUTES)
      .filter(({ chemin }) => inventaire.arbre !== "application" || chemin !== FICHIER_REDIRECTIONS)
      .map((fichier) => {
        if (inventaire.arbre !== "coquille" || fichier.chemin !== FICHIER_HEADERS) return fichier;
        if (fichier.sha256 !== empreinte(entetesCoquille.pages)) {
          throw new Error("Les en-têtes de la coquille Pages diffèrent de leur compilation.");
        }
        // Pages consomme ce fichier de configuration. L'inventaire logique porte sa source.
        return {
          chemin: FICHIER_HEADERS,
          octets: Buffer.byteLength(entetesCoquille.source),
          sha256: empreinte(entetesCoquille.source),
        };
      });
    if (inventaire.arbre === "coquille") {
      for (const [url, { cle }] of Object.entries(objets)) {
        const mesure = objetsLus.get(cle);
        if (!mesure) throw new Error(`Objet R2 absent : ${cle}.`);
        serves.push({ ...mesure, chemin: url.slice(1) });
      }
    }
    if (!comparer(inventaire, serves).conforme) {
      throw new Error(`La distribution préparée diffère de l'inventaire ${inventaire.arbre}.`);
    }
  }
}

async function preparer(source, destination) {
  source = await realpath(source);
  destination = join(await realpath(dirname(resolve(destination))), basename(resolve(destination)));
  if (destination === source || destination.startsWith(source + sep)) {
    throw new Error("Choisir un nouveau répertoire de sortie hors de la publication source.");
  }
  const coquille = join(source, "coquille");
  const inventaires = [
    await lireArbre(coquille, "coquille"),
    await lireArbre(join(source, "application"), "application"),
  ];
  const [inventaireCoquille, inventaireApplication] = inventaires;
  if (
    inventaireCoquille.commit.empreinte !== inventaireApplication.commit.empreinte ||
    inventaireCoquille.origine === inventaireApplication.origine
  ) {
    throw new Error(
      "Les arbres doivent provenir du même commit et viser deux origines distinctes.",
    );
  }
  const entetesSource = await readFile(join(coquille, FICHIER_HEADERS), "utf8");
  const entetesPages = rendreHeadersPourPages(entetesSource);
  const regles = analyserHeaders(entetesSource);
  const objets = await planifierLesObjets(coquille, inventaireCoquille, regles);
  await mkdir(destination);
  try {
    await ecrireLaDistribution(source, destination, inventaires, objets);
    await writeFile(join(destination, "coquille", FICHIER_HEADERS), entetesPages);
    await verifierLaDistribution(destination, inventaires, objets, {
      source: entetesSource,
      pages: entetesPages,
    });
  } catch (erreur) {
    await rm(destination, { recursive: true, force: true });
    throw erreur;
  }
  console.log(
    `Préparation vérifiée dans ${destination} : ${Object.keys(objets).length} URL servie(s) par R2.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const arguments_ = process.argv.slice(2);
    if (arguments_.length !== 2)
      throw new Error("Usage : node tools/preparer-pages-r2.mjs <publication> <dossier-neuf>");
    await preparer(...arguments_);
  } catch (erreur) {
    process.stderr.write(`${erreur.message}\n`);
    process.exitCode = 1;
  }
}
