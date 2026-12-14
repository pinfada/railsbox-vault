// Produit `manifest.json` à partir des artefacts présents sur le disque.
//
// Les artefacts binaires ne sont pas commités ; le manifeste l'est. C'est donc
// lui, et lui seul, qui atteste ce qui a été construit : nom, taille, empreinte,
// licence, origine, versions de la chaîne. `npm run test:vm` s'y réfère pour
// affirmer qu'il a booté l'image décrite, et pas une autre.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { ARTEFACTS_ATTENDUS, construireManifeste, validerManifeste } from "./manifest-contract.mjs";
import { validerPaquet } from "../paquet/contrat-du-paquet.mjs";
import { nomServi } from "../paquet/compression.mjs";
import { comparerVersions, estUneVersion } from "../../src/coquille/dephasage.mjs";
import { declarationParametresValide } from "../../src/vm/parametres-applicatifs.mjs";
import { estUnTagValide } from "../../src/coquille/identite-editeur.mjs";
import { estUnPrefixeDeDistribution } from "../../src/coquille/lien-distribution.mjs";
import { racineDeFichier } from "../paquet/racine-des-tranches.mjs";

const dossierOutils = dirname(fileURLToPath(import.meta.url));
export const RACINE_DEPOT = resolve(dossierOutils, "..", "..");
export const DOSSIER_ARTEFACTS = join(RACINE_DEPOT, "artifacts", "reference-image");
export const CHEMIN_MANIFESTE = join(dossierOutils, "manifest.json");
export const PREFIXE_REFERENCE = "/artifacts/reference-image/";

/**
 * Le DESCRIPTEUR D'APPLICATION, servi par l'origine de confiance (#163, ADR 0030).
 *
 * Le manifeste ci-dessus vit dans `tools/` : il atteste ce qui a été CONSTRUIT, et il est commité.
 * La coquille de produit, elle, ne peut lire que ce que son origine sert — `public/`, `src/`,
 * `vendor/` et `artifacts/` (`tools/serve.mjs`). Sans un descripteur servi, elle ne saurait ni la
 * taille du disque à installer, ni la ligne de commande du guest, ni l'identité que le manifeste du
 * volume doit déclarer : elle devrait les recevoir d'un harnais, c'est-à-dire du chemin que #162 a
 * précisément fermé.
 *
 * Il ne porte AUCUN secret : des noms d'artefacts, des tailles et une ligne de commande, tous déjà
 * publics dans le manifeste. Il n'entre dans aucune archive et ne décrit aucun volume d'utilisateur.
 */
export const CHEMIN_DESCRIPTEUR_APPLICATIF = join(RACINE_DEPOT, "artifacts", "application.json");

/**
 * Version du descripteur. Un lecteur d'une autre version refuse plutôt que de deviner.
 *
 * **v3 depuis #298 (ADR 0046 § 6) : `boot.empreintes` — noyau, initrd, BIOS — est OBLIGATOIRE ; un lecteur d'avant, qui
 * accepte la v2 et ignore ce bloc, refuse la v3.** v2 depuis #236 : le disque unique (`disque`) a disparu, remplacé par les trois morceaux du
 * paquet applicatif — le `rootfs` et le `paquet`, que la coquille RANGE dans un `hda` composé, et la
 * `graine`, qu'elle VERSE dans le volume de données. Chacun porte désormais son EMPREINTE, que
 * l'installation et le boot confrontent aux octets reçus ; la v1 ne portait que des tailles.
 *
 * Aucune compatibilité v1 n'est portée : aucun déploiement réel n'existe (ADR 0041), et un lecteur
 * qui accepterait les deux formes accepterait aussi un descripteur sans empreinte.
 */
export const DESCRIPTEUR_APPLICATIF_VERSION = 3;

/** Refuse un plancher qui n'est pas du SemVer strict, ou qui dépasse la version publiée. */
function validerLePlancher(plancher, version) {
  if (plancher === null) return;
  if (!estUneVersion(plancher)) {
    throw new Error(
      `plancher refusé : « ${String(plancher)} » n'est pas une version SemVer stricte.`,
    );
  }
  if (comparerVersions(plancher, version) > 0) {
    throw new Error(
      `plancher refusé : ${plancher} est supérieur à la version publiée ${version} — il revendiquerait sa propre révocation.`,
    );
  }
}

/**
 * La valeur de `--plancher` dans les arguments (`--plancher X.Y.Z` ou `--plancher=X.Y.Z`), ou `null`.
 * Sans valeur, vide ou répété : une erreur — jamais un plancher deviné.
 *
 * @param {string[]} argv
 * @returns {string | null}
 */
export function plancherDesArguments(argv) {
  const valeurs = [];
  argv.forEach((argument, index) => {
    if (argument === "--plancher") valeurs.push(argv[index + 1]);
    else if (argument.startsWith("--plancher=")) valeurs.push(argument.slice("--plancher=".length));
  });
  if (valeurs.length > 1) throw new Error("plancher refusé : --plancher est donné plusieurs fois.");
  if (valeurs.length === 0) return null;
  if (valeurs[0] === undefined || valeurs[0] === "" || valeurs[0].startsWith("--")) {
    throw new Error("plancher refusé : --plancher demande une version X.Y.Z.");
  }
  return valeurs[0];
}

function valeurDOption(argv, option, attendu) {
  const valeurs = [];
  argv.forEach((argument, index) => {
    if (argument === option) valeurs.push(argv[index + 1]);
    else if (argument.startsWith(`${option}=`)) valeurs.push(argument.slice(option.length + 1));
  });
  if (valeurs.length > 1) throw new Error(`${option} est donné plusieurs fois.`);
  if (valeurs.length === 0) return null;
  const [valeur] = valeurs;
  if (valeur === undefined || valeur === "" || valeur.startsWith("--")) {
    throw new Error(`${option} demande ${attendu}.`);
  }
  return valeur;
}

export function optionsDuManifeste(argv) {
  return {
    plancher: plancherDesArguments(argv),
    prefixe: valeurDOption(argv, "--prefixe", "un chemin servi") ?? PREFIXE_REFERENCE,
    latest: valeurDOption(argv, "--latest", "un chemin de sortie"),
    tag: valeurDOption(argv, "--tag", "une étiquette vX.Y.Z"),
  };
}

export function validerLePrefixe(prefixe) {
  if (prefixe === PREFIXE_REFERENCE || estUnPrefixeDeDistribution(prefixe)) return;
  throw new Error("préfixe refusé : attendu /distributions/github.com/<owner>/<repo>/.");
}

/** Pointeur déduit de la version, avec égalité exacte si l'étiquette vient de la CI. */
export function pointeurLatest(version, tag = `v${version}`) {
  if (!estUnTagValide(tag) || tag !== `v${version}`) {
    throw new Error("étiquette refusée : le tag vX.Y.Z doit correspondre à application.version.");
  }
  return { tag };
}

function lireLesArtefactsDuDescripteur(manifeste) {
  const trouver = (nom, role) => {
    const trouve = manifeste.artifacts.find((candidat) => candidat.name === nom);
    if (trouve === undefined) {
      throw new Error(`Aucun artefact « ${nom} » dans le manifeste : rien à servir pour ${role}.`);
    }
    return trouve;
  };
  // Pour un morceau gzip, l'empreinte et la taille d'image portent sur les octets décompressés.
  const morceau = (nomImage, nomServi, role) => {
    const image = trouver(nomImage, role);
    const racine = image.racine === undefined ? {} : { racine: image.racine };
    if (nomServi === undefined || nomServi === null) {
      return { nom: nomImage, octets: image.byteSize, sha256: image.sha256, ...racine };
    }
    return {
      nom: nomServi,
      octets: image.byteSize,
      sha256: image.sha256,
      ...racine,
      compression: "gzip",
      transfertOctets: trouver(nomServi, role).byteSize,
    };
  };
  const artefact = (role) => morceau(manifeste.boot[role], manifeste.boot.servis?.[role], role);
  const empreintes = {};
  for (const role of ["kernel", "initrd", "bios", "vgaBios"]) {
    const trouve = trouver(manifeste.boot[role], `l'empreinte du boot (${role})`);
    empreintes[role] = { sha256: trouve.sha256, octets: trouve.byteSize };
  }
  return { morceau, artefact, empreintes };
}

function parametresDuDescripteur(manifeste, autoriserParametres) {
  const { parametres, manifestVersion } = manifeste;
  if (parametres === undefined && manifestVersion !== 2) {
    return { descripteurVersion: DESCRIPTEUR_APPLICATIF_VERSION };
  }
  if (
    manifestVersion !== 2 ||
    autoriserParametres !== true ||
    !declarationParametresValide(parametres)
  ) {
    throw new Error("Déclaration des paramètres indisponible ou refusée.");
  }
  return { descripteurVersion: 4, parametres: parametres.map((parametre) => ({ ...parametre })) };
}

/**
 * Dérive le descripteur applicatif du manifeste d'image, sans rien y ajouter qui ne s'y trouve.
 *
 * `runtime.version` vient de `package.json` : c'est le plus ancien runtime autorisé à écrire le
 * volume (`minWriter`, format v2), et le banc déclare déjà la version en cours — le choix le plus
 * strict. Le recopier ici garde les deux chemins sur la même règle.
 *
 * `plancher` (#347, ADR 0059 § 4) : la révocation par l'auteur. Une version SemVer stricte, jamais
 * supérieure à celle que ce descripteur publie, sérialisée au premier niveau de `application.json` — où
 * la signature de la distribution la couvre. Absent, le descripteur n'a pas de champ `plancher` : il
 * ne change pas d'un octet.
 *
 * @param {Record<string, any>} manifeste
 * @param {string} versionRuntime
 * @param {{ plancher?: string | null, prefixe?: string, autoriserParametres?: boolean }} [options]
 */
export function descripteurApplicatif(
  manifeste,
  versionRuntime,
  { plancher = null, prefixe = PREFIXE_REFERENCE, autoriserParametres = false } = {},
) {
  const declaration = parametresDuDescripteur(manifeste, autoriserParametres);
  validerLePlancher(plancher, manifeste.application.version);
  validerLePrefixe(prefixe);
  const { morceau, artefact, empreintes } = lireLesArtefactsDuDescripteur(manifeste);
  return {
    ...declaration,
    application: {
      id: manifeste.application.id,
      version: manifeste.application.version,
      schema: manifeste.application.schema,
    },
    runtime: { version: versionRuntime },
    rootfs: artefact("rootfs"),
    paquet: artefact("paquet"),
    graine: { ...artefact("graine"), disqueOctets: manifeste.donnees.disqueOctets },
    boot: {
      cmdline: manifeste.boot.cmdline,
      memoireOctets: manifeste.boot.memoryMiB * 1024 * 1024,
      kernel: manifeste.boot.kernel,
      initrd: manifeste.boot.initrd,
      bios: manifeste.boot.bios,
      vgaBios: manifeste.boot.vgaBios,
      empreintes,
    },
    prefixeDesArtefacts: prefixe,
    ...(plancher === null ? {} : { plancher }),
    ...(manifeste.precedent === undefined
      ? {}
      : {
          precedent: {
            application: manifeste.precedent.application,
            paquet: morceau(
              manifeste.precedent.paquet,
              manifeste.precedent.servis?.paquet,
              "précédent",
            ),
          },
        }),
  };
}

/**
 * Métadonnées non calculables : rôle, licence et origine de chaque artefact.
 * Une empreinte sans provenance n'est pas une preuve exploitable.
 *
 * @param {Record<string, any>} sources
 * @returns {Record<string, { role: string, license: string, origin: string }>}
 */
export function metadonneesArtefacts(sources, paquet) {
  const construitPar = "tools/build-reference-image/guest.Dockerfile";
  const firmware = Object.fromEntries(
    sources.firmware.files.map((fichier) => [
      fichier.name,
      {
        role: fichier.name === "seabios.bin" ? "bios" : "vga-bios",
        license: fichier.license,
        origin: `${sources.firmware.origin} @ ${sources.firmware.commit}`,
      },
    ]),
  );

  return {
    "reference-rootfs.ext4": {
      role: "hda — rootfs du guest",
      license: `Debian ${sources.debian.suite} (licences libres diverses) ; Ruby ${sources.ruby.version} (${sources.ruby.license})`,
      origin: `${construitPar} (cible rootfs)`,
    },
    "reference-rootfs-vmlinuz": {
      role: "noyau Linux, démarré directement par v86",
      license: "GPL-2.0-only (paquet Debian linux-image-686)",
      origin: `${construitPar} (cible rootfs)`,
    },
    "reference-rootfs-initrd": {
      role: "initrd (pilotes ext2/ext4 avant montage de la racine)",
      license: "licences libres diverses (initramfs-tools et modules Debian)",
      origin: `${construitPar} (cible rootfs)`,
    },
    [paquet.image.name]: {
      role: "partition 2 de hda — paquet applicatif : arbre de l'application, bundle i386, cache Bootsnap",
      license: paquet.licence,
      origin: `${construitPar} (cible disque-app), npm run app:paquet`,
    },
    [paquet.graine.name]: {
      role: "graine du volume de données — base SQLite migrée et vide, storage/ vide, marqueur de schéma",
      license: paquet.licence,
      origin: `${construitPar} (cible disque-app), npm run app:paquet`,
    },
    ...firmware,
  };
}

/** Où la fabrication dépose le contrat du paquet applicatif construit (`npm run app:paquet`). */
export const NOM_DU_CONTRAT_DE_PAQUET = "paquet.json";

/**
 * LIT le contrat du paquet déposé par la fabrication, et le REFUSE s'il n'est pas conforme.
 *
 * Sans lui, le manifeste ne peut rien dire : les noms des deux images portent leur empreinte, le
 * schéma vient de la base migrée, et la taille du disque de données est celle que la graine a
 * reçue. Rien de tout cela n'est devinable depuis `sources.json`.
 *
 * @param {string} dossierArtefacts
 */
export function lirePaquetApplicatif(dossierArtefacts) {
  const chemin = join(dossierArtefacts, NOM_DU_CONTRAT_DE_PAQUET);
  if (!existsSync(chemin)) {
    throw new Error(
      `contrat de paquet absent (${chemin}) — fabriquer le paquet d'abord : npm run app:paquet`,
    );
  }
  const paquet = JSON.parse(readFileSync(chemin, "utf8"));
  const anomalies = validerPaquet(paquet, { autoriserParametres: true });
  if (anomalies.length > 0) {
    const detail = anomalies.map((anomalie) => `  · [${anomalie.code}] ${anomalie.message}`);
    throw new Error(["contrat de paquet refusé :", ...detail].join("\n"));
  }
  return paquet;
}

/**
 * @param {string} chemin
 * @returns {{ byteSize: number, sha256: string }}
 */
export function empreinteFichier(chemin) {
  const contenu = readFileSync(chemin);
  return {
    byteSize: statSync(chemin).size,
    sha256: createHash("sha256").update(contenu).digest("hex"),
  };
}

/** Les images que le magasin range (rootfs, paquet courant et précédent) : elles portent une racine. */
function imagesServiesDansLeMagasin({ paquet, precedent }) {
  return new Set(
    ["reference-rootfs.ext4", paquet.image.name, precedent?.image.name].filter(Boolean),
  );
}

/**
 * @param {{ dossierArtefacts?: string, environnement?: Record<string, string> }} [options]
 * @returns {Record<string, any>}
 */
export function assemblerManifeste(options = {}) {
  const dossierArtefacts = options.dossierArtefacts ?? DOSSIER_ARTEFACTS;
  const paquet = options.paquet ?? lirePaquetApplicatif(dossierArtefacts);
  const sources = JSON.parse(readFileSync(join(dossierOutils, "sources.json"), "utf8"));
  const invariant = JSON.parse(
    readFileSync(join(RACINE_DEPOT, "apps", "reference", "vault-invariant.json"), "utf8"),
  );
  const verrou = readFileSync(join(RACINE_DEPOT, "apps", "reference", "Gemfile.lock"), "utf8");
  const rails = verrou.match(/^\s+railties \(([^)]+)\)/m)?.[1];
  if (rails === undefined) {
    throw new Error("version de Rails introuvable dans apps/reference/Gemfile.lock");
  }

  const retenu = precedentRetenu(
    paquet,
    options.precedent === undefined ? lirePaquetPrecedent(dossierArtefacts) : options.precedent,
  );
  if (retenu.ecarte !== null) (options.dire ?? console.log)(retenu.ecarte);
  const precedent = retenu.precedent;
  const metadonnees = {
    ...metadonneesArtefacts(sources, paquet),
    ...(precedent === null ? {} : metadonneesArtefacts(sources, precedent)),
  };
  const rootfs = join(dossierArtefacts, "reference-rootfs.ext4");
  const rootfsServi = existsSync(rootfs)
    ? nomServi("reference-rootfs.ext4", empreinteFichier(rootfs).sha256)
    : null;
  const artefacts = [];
  const manquants = [];
  for (const nom of nomsAttendus({ paquet, precedent, rootfsServi })) {
    const chemin = join(dossierArtefacts, nom);
    if (!existsSync(chemin)) {
      manquants.push(nom);
      continue;
    }
    const decrit = metadonnees[nom] ?? metadonneesDUnServi(nom);
    const servi = imagesServiesDansLeMagasin({ paquet, precedent }).has(nom);
    const empreinte = empreinteFichier(chemin);
    artefacts.push({
      name: nom,
      ...decrit,
      ...empreinte,
      // La racine est confrontée au sha256 déclaré du même fichier (revue du 04/10/2026, constat 2).
      ...(servi ? { racine: racineDeFichier(chemin, empreinte.sha256) } : {}),
    });
  }
  if (manquants.length > 0) {
    throw new Error(motifDesManquants({ manquants, precedent, dossierArtefacts }));
  }

  return construireManifeste({
    sources,
    artefacts,
    invariant,
    paquet,
    precedent,
    rootfsServi,
    rails,
    environnement: options.environnement ?? environnementCourant(),
    autoriserParametres: true,
    genereLe: new Date().toISOString(),
  });
}

/**
 * Les noms que le manifeste doit trouver : l'image de référence, le paquet courant et sa graine, le
 * PRÉCÉDENT et sa graine (rétention 1, #236 T2), et le fichier SERVI — gzip — de chacun.
 */
function nomsAttendus({ paquet, precedent, rootfsServi }) {
  const duPaquet = (contrat) => [
    contrat.image.name,
    contrat.graine.name,
    contrat.image.servi.name,
    contrat.graine.servi.name,
  ];
  return [
    ...ARTEFACTS_ATTENDUS,
    ...(rootfsServi === null ? [] : [rootfsServi]),
    ...duPaquet(paquet),
    ...(precedent === null ? [] : duPaquet(precedent)),
  ];
}

/**
 * Le PRÉCÉDENT RETENU (recette QA de la PR #249, Q4) : un précédent n'est gardé que s'il est une
 * version STRICTEMENT antérieure de la MÊME application (ADR 0042, § 4). Sinon il est ÉCARTÉ — le
 * descripteur sert le courant seul — et une ligne le dit, avec le geste qui retire le contrat.
 *
 * @param {{ application: { id: string, version: string } }} paquet
 * @param {{ application: { id: string, version: string } } | null} precedent
 * @returns {{ precedent: object | null, ecarte: string | null }}
 */
export function precedentRetenu(paquet, precedent) {
  if (precedent === null || precedent === undefined) return { precedent: null, ecarte: null };
  const [courant, ancien] = [paquet.application, precedent.application];
  const nommer = (application) => `${application.id} ${application.version}`;
  const suite =
    ` : le descripteur sert ${nommer(courant)} seul. Pour retirer ce précédent : ` +
    "`npm run app:paquet -- --retirer-precedent`.";
  if (ancien.id !== courant.id) {
    return {
      precedent: null,
      ecarte: `→ précédent écarté : ${nommer(ancien)} est une AUTRE application que ${courant.id}${suite}`,
    };
  }
  const anterieur =
    estUneVersion(ancien.version) &&
    estUneVersion(courant.version) &&
    comparerVersions(ancien.version, courant.version) < 0;
  if (!anterieur) {
    return {
      precedent: null,
      ecarte: `→ précédent écarté : ${nommer(ancien)} n'est pas antérieur à ${courant.version}${suite}`,
    };
  }
  return { precedent, ecarte: null };
}

/**
 * Ce que dit l'outil quand des artefacts manquent : la VRAIE cause (recette QA de la PR #249, Q5). Si
 * seules les images du précédent manquent, construire l'image n'y changerait rien.
 */
function motifDesManquants({ manquants, precedent, dossierArtefacts }) {
  const duPrecedent =
    precedent === null
      ? []
      : [
          precedent.image.name,
          precedent.graine.name,
          precedent.image.servi.name,
          precedent.graine.servi.name,
        ];
  if (manquants.every((nom) => duPrecedent.includes(nom))) {
    const nom = `${precedent.application.id} ${precedent.application.version}`;
    return (
      `le paquet précédent ${nom}, que ${NOM_DU_CONTRAT_PRECEDENT} désigne, n'a plus ses images dans ` +
      `${dossierArtefacts} : ${manquants.join(", ")}\n` +
      "Pour servir la version courante seule : npm run app:paquet -- --retirer-precedent ; pour " +
      "garder ce précédent : le refabriquer (npm run app:paquet -- --precedent --source <sa source>)."
    );
  }
  return (
    `artefacts absents de ${dossierArtefacts} : ${manquants.join(", ")}\n` +
    "Construire l'image d'abord : npm run image:build (le paquet seul : npm run app:paquet)"
  );
}

/** Rôle, licence et origine d'un fichier SERVI : ceux de l'image qu'il compresse. */
function metadonneesDUnServi(nom) {
  return {
    role: `fichier servi, gzip déterministe (#236 T2) de l'image ${nom.replace(/.gz$/, "")}`,
    license: "celle de l'image compressée",
    origin: "tools/paquet/compression.mjs (gzip -9, en-tête sans nom ni date, OS inconnu)",
  };
}

/** Le contrat du paquet PRÉCÉDENT (rétention 1), ou `null` s'il n'a pas été fabriqué. */
export function lirePaquetPrecedent(dossierArtefacts) {
  const chemin = join(dossierArtefacts, NOM_DU_CONTRAT_PRECEDENT);
  if (!existsSync(chemin)) return null;
  const precedent = JSON.parse(readFileSync(chemin, "utf8"));
  const anomalies = validerPaquet(precedent, { autoriserParametres: true });
  if (anomalies.length > 0) {
    const detail = anomalies.map((anomalie) => `  · [${anomalie.code}] ${anomalie.message}`);
    throw new Error(["contrat du paquet précédent refusé :", ...detail].join("\n"));
  }
  return precedent;
}

/** Où la fabrication `--precedent` dépose le contrat du paquet précédent. */
export const NOM_DU_CONTRAT_PRECEDENT = "paquet-precedent.json";

/** @returns {Record<string, string>} */
export function environnementCourant() {
  return {
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`,
  };
}

/**
 * @param {{ dossierArtefacts?: string, chemin?: string, cheminDescripteur?: string,
 *           environnement?: Record<string, string>, versionRuntime?: string, plancher?: string | null,
 *           prefixe?: string, latest?: string | null, tag?: string | null }} [options]
 * @returns {{ chemin: string, manifeste: Record<string, any> }}
 */
export function ecrireManifeste(options = {}) {
  const manifeste = assemblerManifeste(options);
  const anomalies = validerManifeste(manifeste, { autoriserParametres: true });
  if (anomalies.length > 0) {
    throw new Error(
      `manifeste refusé :\n${anomalies.map((anomalie) => `  · [${anomalie.code}] ${anomalie.message}`).join("\n")}`,
    );
  }
  // Le descripteur est DÉRIVÉ avant que le moindre fichier ne soit écrit : un plancher refusé (#347)
  // n'abandonne pas un manifeste neuf à côté d'un descripteur ancien.
  const versionRuntime =
    options.versionRuntime ??
    JSON.parse(readFileSync(join(RACINE_DEPOT, "package.json"), "utf8")).version;
  const descripteur = descripteurApplicatif(manifeste, versionRuntime, {
    plancher: options.plancher ?? null,
    prefixe: options.prefixe,
    autoriserParametres: true,
  });
  const chemin = options.chemin ?? CHEMIN_MANIFESTE;
  const cheminDescripteur = options.cheminDescripteur ?? CHEMIN_DESCRIPTEUR_APPLICATIF;
  const { latest, tag } = options;
  const pointeur =
    latest != null || tag != null
      ? pointeurLatest(descripteur.application.version, tag ?? undefined)
      : null;
  if (
    latest != null &&
    [chemin, cheminDescripteur].some((autre) => resolve(autre) === resolve(latest))
  ) {
    throw new Error("--latest demande un chemin distinct du manifeste et du descripteur.");
  }
  ecrireJson(chemin, manifeste, 2);
  ecrireJson(cheminDescripteur, descripteur, 2);
  if (latest != null) ecrireJson(latest, pointeur);
  return { chemin, manifeste, cheminDescripteur };
}

function ecrireJson(chemin, objet, indentation) {
  mkdirSync(dirname(chemin), { recursive: true });
  writeFileSync(chemin, `${JSON.stringify(objet, null, indentation)}\n`, "utf8");
}

const executeDirectement =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (executeDirectement) {
  try {
    const { chemin, manifeste } = ecrireManifeste(optionsDuManifeste(process.argv.slice(2)));
    const mib = (manifeste.totals.byteSize / 1024 / 1024).toFixed(1);
    console.log(`Manifeste écrit : ${chemin}`);
    console.log(`Descripteur applicatif écrit : ${CHEMIN_DESCRIPTEUR_APPLICATIF}`);
    console.log(`  ${manifeste.totals.artifactCount} artefacts, ${mib} Mio au total`);
    for (const artefact of manifeste.artifacts) {
      console.log(
        `  · ${artefact.name.padEnd(28)} ${String(artefact.byteSize).padStart(12)} octets  ${artefact.sha256}`,
      );
    }
  } catch (erreur) {
    console.error(erreur instanceof Error ? erreur.message : String(erreur));
    process.exit(1);
  }
}
