// L'ÉPINGLAGE À LA CRÉATION DU COFFRE (#347, tranche 4 ; ADR 0059 §§ 2, 5, 6).
//
// Lorsqu'un coffre est créé depuis un lien de distribution signée
// (`#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` ou sans `&tag` via `latest.json`) :
//  1. la coquille vérifie la signature Sigstore (chaîne Fulcio, SCT, Rekor, DSSE, sujet,
//     identité stricte, version = étiquette, plancher) AVANT tout geste de création ;
//  2. elle extrait l'identifiant numérique du dépôt (`idDepot`, OID 1.15) du certificat VÉRIFIÉ
//     (jamais du lien ni du bundle brut) et l'affiche à la personne (TOFU transparent, ADR 0059 § 2) ;
//  3. à la création du coffre, le Worker de confiance scelle `epinglage.scelle` avec cette identité
//     exacte et le plancher signé initial.
//
// Pour un projet de la liste de la coquille (`projets-proposes.mjs`, ADR 0067), le numéro de dépôt attendu
// vient de la liste, et non du certificat. Hors liste, l'étape 2 reste telle quelle.
//
// Sans lien de distribution, ce module rend `{ present: false }` et n'écrit rien : rétrocompatibilité
// 100 % préservée pour les coffres locaux et le catalogue `#ouvrir=<id>` (#368).

import { lireLeDescripteur } from "./descripteur-applicatif.mjs";
import { chargerLaRacine, rangerLEpinglage } from "./distribution-du-demarrage.mjs";
import { verifierDistributionSignee } from "./distribution-signee.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  estUnDepotValide,
  estUnIdentifiantDeDepot,
  estUnTagValide,
  WORKFLOWS_ADMIS,
} from "./identite-editeur.mjs";
import { estUnDepotDeDistribution, resoudreFragment } from "./lien-distribution.mjs";
import {
  PROJETS_PROPOSES,
  REFUS_DE_PROJET,
  fragmentDuProjet,
  projetPropose,
} from "./projets-proposes.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";
import { verifierBundleSigstore } from "./verificateur-sigstore.mjs";
import { estUneVersion } from "./dephasage.mjs";

/** Champ du message `inventaireReponse` qui porte l'identité vérifiée (ou le refus) à la création. */
export const CHAMP_DISTRIBUTION_CREATION = "distributionCreation";

const RAISONS_REFUS_CREATION = Object.freeze([
  "indisponible",
  "lien-invalide",
  "non-signee",
  REFUS_DE_PROJET.momentanementInjoignable,
]);

function raisonPubliee(raison) {
  if (raison === "lien-invalide") return "lien-invalide";
  if (raison === "descripteur-indisponible") return "indisponible";
  if (raison === REFUS_DE_PROJET.momentanementInjoignable) return raison;
  return "non-signee";
}

const refusCreation = (code, raison, depot = null) =>
  Object.freeze({ present: true, ok: false, code, raison, ...(depot ? { depot } : {}) });
const lecturesVerifiees = new WeakMap();
const DUREE_RELECTURE_CREATION_MS = 60_000;
let lectureApresCreation = null;

async function chargerRacine(racine) {
  try {
    return typeof racine === "function" ? await racine() : racine;
  } catch {
    return null;
  }
}

/**
 * Ce que le lien désigne. Un projet de la liste est lu sous le nom de la liste, quelles que soient les
 * majuscules du lien ; un dépôt hors liste est lu tel que le lien l'écrit.
 */
function designer(fragment, projets) {
  const resolu = resoudreFragment(fragment);
  const projet = resolu.mode === "distribution" ? projetPropose(resolu.lien.depot, projets) : null;
  if (projet === null) return { resolu, projet, fragmentLu: fragment };
  const fragmentLu = fragmentDuProjet(projet, resolu.lien.tag);
  return { resolu: resoudreFragment(fragmentLu), projet, fragmentLu };
}

/** Le numéro de dépôt exigé : celui de la référence, celui de la liste, ou celui du certificat vérifié. */
function numeroAttendu(depot, projet, certificat) {
  if (depot === IDENTITE_REFERENCE.depot) return IDENTITE_REFERENCE.idDepot;
  return projet === null ? certificat?.idDepot : projet.idDepot;
}

async function verifierIdentiteEtPlancherCreation({ crypto, lu, resolu, projet, racine }) {
  const { depot, workflow } = resolu.lien;
  const epinglage = Object.freeze({
    depot,
    idDepot: numeroAttendu(depot, projet, crypto.certificat),
    workflow,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  });
  const verdict = await verifierDistributionSignee(
    { bundle: lu.bundle, octets: lu.octets, racine, epinglage, tag: lu.tag },
    // Hors liste, l'identifiant du dépôt tiers vient du certificat que cet appel vient de vérifier.
    { verifierBundle: async () => crypto },
  );
  if (!verdict.ok) {
    const raison = verdict.raison === "epinglage-invalide" ? "idDepot" : verdict.raison;
    return refusCreation(verdict.code, raison, depot);
  }
  return Object.freeze({
    present: true,
    ok: true,
    epinglage,
    tag: lu.tag,
    version: verdict.version,
    plancherSigne: verdict.nouveauPlancher,
    viaLatest: resolu.lien.tag === null,
  });
}

/**
 * Vérifie une distribution signée AVANT la création d'un coffre neuf, sans rien écrire.
 *
 * @param {{ fragment?: string, recuperer?: typeof fetch,
 *           racine?: object | (() => Promise<object>),
 *           verifierBundle?: typeof verifierBundleSigstore,
 *           origine?: string | null,
 *           projets?: readonly { depot: string, idDepot: string }[] }} [options]
 *   `projets` est injecté par les épreuves ; le produit n'en passe aucun.
 */
export async function verifierDistributionPourCreation(options = {}) {
  const { creation, lu } = await lireLaDistributionPourCreation(options);
  if (creation.ok === true) {
    lecturesVerifiees.set(creation, { fragment: options.fragment, lu });
  }
  return creation;
}

/**
 * Lecture et vérification indépendantes, y compris dans le Worker de préchargement.
 *
 * Un projet de la liste qui n'a pas pu être lu est dit « momentanément injoignable », quel que soit le
 * fichier manquant : la lecture ne sépare pas une panne d'un fichier absent. Rien d'autre n'est essayé.
 */
export async function lireLaDistributionPourCreation({
  fragment = "",
  recuperer = globalThis.fetch,
  racine = chargerLaRacine,
  verifierBundle = verifierBundleSigstore,
  origine = globalThis.location?.origin ?? null,
  projets = PROJETS_PROPOSES,
} = {}) {
  const { resolu, projet, fragmentLu } = designer(fragment, projets);
  if (resolu.mode === "defaut" || resolu.mode === "catalogue") {
    return { creation: Object.freeze({ present: false }) };
  }
  if (resolu.mode === "refus") {
    return { creation: refusCreation(C.distributionNonSignee, "lien-invalide") };
  }
  const depot = resolu.lien.depot;
  const refusDeLecture = (raison) => ({
    creation: refusCreation(
      C.distributionNonSignee,
      projet === null ? raison : REFUS_DE_PROJET.momentanementInjoignable,
      depot,
    ),
  });
  const lu = await lireLeDescripteur({
    recuperer,
    fragment: fragmentLu,
    distribution: true,
    origine,
  });
  if (!lu.present) return refusDeLecture("descripteur-indisponible");
  if (!(lu.octets instanceof Uint8Array) || lu.bundle === null || typeof lu.bundle !== "object") {
    return refusDeLecture("bundle-absent");
  }
  const racineChargee = await chargerRacine(racine);
  if (racineChargee === null) return refusDeLecture("racine-illisible");
  const crypto = await verifierBundle({ bundle: lu.bundle, racine: racineChargee });
  if (!crypto.ok) return { creation: refusCreation(crypto.code, crypto.raison, depot) };
  const creation = await verifierIdentiteEtPlancherCreation({
    crypto,
    lu,
    resolu,
    projet,
    racine: racineChargee,
  });
  return creation.ok ? { creation, lu } : { creation };
}

/**
 * Scelle `epinglage.scelle` à la création du coffre avec l'identité vérifiée et le plancher initial.
 * Refuse de sceller si la vérification a échoué ou si l'écriture échoue.
 *
 * @param {{ creation: object | null | undefined, magasin: object | null,
 *           cleDeVolume: () => Promise<Uint8Array>, maintenant?: () => number }} entrees
 */
export async function scellerEpinglageDeCreation({
  creation,
  magasin,
  cleDeVolume,
  maintenant = Date.now,
}) {
  if (!creation || creation.present !== true) return Object.freeze({ scelle: false });
  if (creation.ok !== true) {
    const code = creation.code ?? C.distributionNonSignee;
    throw Object.assign(new Error(`Création refusée par la distribution signée (${code}).`), {
      code,
    });
  }
  let epingleLe;
  const resultat = await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: creation.epinglage,
    plancherSigne: creation.plancherSigne ?? null,
    maintenant: () => (epingleLe = maintenant()),
  });
  if (resultat !== "range") {
    throw Object.assign(
      new Error(`Échec de l'écriture locale de l'épinglage éditeur (${resultat}).`),
      {
        code: C.gesteRompu,
      },
    );
  }
  const lecture = lecturesVerifiees.get(creation);
  lecturesVerifiees.delete(creation);
  lectureApresCreation =
    lecture === undefined || epingleLe === undefined
      ? null
      : {
          ...lecture,
          epingleLe,
          expireA: performance.now() + DUREE_RELECTURE_CREATION_MS,
        };
  return Object.freeze({
    scelle: true,
    epinglage: creation.epinglage,
    plancherSigne: creation.plancherSigne ?? null,
  });
}

/**
 * Réutilise les octets et le bundle de la création dans le même Worker, jusqu'au premier boot.
 * Le constat et le boot relisent l'épinglage scellé et vérifient chacun la signature.
 */
export function relireLaDistributionDeCreation({ fragment, etat, consommer }) {
  const lecture = lectureApresCreation;
  if (lecture === null) return undefined;
  const expiree = performance.now() >= lecture.expireA;
  if (consommer || expiree) lectureApresCreation = null;
  if (
    expiree ||
    globalThis.navigator?.onLine === false ||
    lecture.fragment !== fragment ||
    etat === null ||
    lecture.epingleLe !== etat.epingleLe ||
    lecture.lu.lien.depot !== etat.epinglage.depot
  )
    return undefined;
  return lecture.lu;
}

/**
 * Projette le verdict de création en données plates sûres pour le canal privilégié (`sansCapacite`).
 *
 * @param {object | null | undefined} creation
 */
export function resumeDeCreationPublie(creation) {
  if (!creation || creation.present !== true) return null;
  if (creation.ok !== true) {
    const depot = estUnDepotDeDistribution(creation.depot) ? creation.depot : null;
    const raison = raisonPubliee(creation.raison);
    return Object.freeze({
      ok: false,
      code: typeof creation.code === "string" ? creation.code : C.distributionNonSignee,
      raison,
      ...(depot === null ? {} : { depot }),
    });
  }
  return Object.freeze({
    ok: true,
    depot: creation.epinglage.depot,
    idDepot: creation.epinglage.idDepot,
    workflow: creation.epinglage.workflow,
    tag: creation.tag,
    version: creation.version,
    plancherSigne: creation.plancherSigne ?? null,
    viaLatest: creation.viaLatest === true,
  });
}

/** Relit et normalise `distributionCreation` d'une réponse d'inventaire, ou `null`. */
export function distributionCreationDuMessage(corps) {
  const brut = corps?.[CHAMP_DISTRIBUTION_CREATION];
  if (brut === null || typeof brut !== "object" || typeof brut.ok !== "boolean") return null;
  if (!brut.ok) {
    if (typeof brut.code !== "string") return null;
    const depot = estUnDepotDeDistribution(brut.depot) ? brut.depot : null;
    const raison = RAISONS_REFUS_CREATION.includes(brut.raison) ? brut.raison : null;
    return Object.freeze({
      ok: false,
      code: brut.code,
      ...(raison === null ? {} : { raison }),
      ...(depot === null ? {} : { depot }),
    });
  }
  if (
    !estUnDepotValide(brut.depot) ||
    !estUnIdentifiantDeDepot(brut.idDepot) ||
    !WORKFLOWS_ADMIS.includes(brut.workflow) ||
    !estUnTagValide(brut.tag) ||
    !estUneVersion(brut.version) ||
    (brut.plancherSigne !== null && !estUneVersion(brut.plancherSigne))
  ) {
    return null;
  }
  return Object.freeze({
    ok: true,
    depot: brut.depot,
    idDepot: brut.idDepot,
    workflow: brut.workflow,
    tag: brut.tag,
    version: brut.version,
    plancherSigne: brut.plancherSigne,
    viaLatest: brut.viaLatest === true,
  });
}

/**
 * Les textes affichés sur l'écran de création pour l'identité vérifiée (ADR 0059 §§ 2, 5).
 *
 * @param {{ depot: string, idDepot: string, tag: string, workflow: string, origine: string }} infos
 */
export function textesEditeurVerifie({ depot, idDepot, tag, workflow, origine }) {
  return Object.freeze({
    titre: "Éditeur vérifié",
    identite: `Éditeur : github.com/${depot} (dépôt n° ${idDepot}).`,
    publication: `Version : ${tag} — publiée par ${workflow}.`,
    epinglage:
      "Ce coffre n'acceptera que les versions publiées par ce dépôt. Vérifiez que c'est bien celui " +
      "de l'application que vous voulez.",
    origineCoquille:
      `La coquille de ce coffre vient de ${origine}. Ce coffre fait confiance à cette origine ` +
      "pour son code ; il ne lui fait plus confiance pour les versions de l'application.",
  });
}

const URL_GUIDE_PUBLICATION =
  "https://github.com/pinfada/railsbox-vault/blob/main/docs/publier-son-application.md";

function blocProprietaireIndisponible(depot, nom, raison) {
  const indispo = raison === "indisponible";
  const diagnostic = indispo
    ? `Pour que ${nom} s'ouvre dans un coffre sans rien installer sur votre poste, publiez une ` +
      "distribution signée depuis GitHub (GitHub Actions + GitHub Pages). Les dépôts privés ne " +
      "peuvent pas encore être ouverts par un lien public."
    : `La distribution trouvée pour ${nom} n'a pas une signature valide issue de ` +
      ".github/workflows/ouvrir-dans-un-coffre.yml sur une étiquette vX.Y.Z. Publiez-la depuis " +
      "ce workflow sur GitHub Actions.";
  const lienWorkflow = indispo
    ? Object.freeze({
        libelle: `Créer le workflow sur ${nom}`,
        href: `https://github.com/${depot}/new/main?filename=.github/workflows/ouvrir-dans-un-coffre.yml`,
      })
    : Object.freeze({
        libelle: `Vérifier les workflows sur ${nom}`,
        href: `https://github.com/${depot}/actions`,
      });
  return Object.freeze({
    titre: "Vous êtes le propriétaire de cette application ?",
    diagnostic,
    etapes: Object.freeze([
      "Ajouter .github/workflows/ouvrir-dans-un-coffre.yml sur la branche par défaut (main ou master) depuis l'interface web de GitHub, sans terminal ni Docker.",
      "Activer GitHub Pages avec la source « GitHub Actions » dans les réglages du dépôt.",
      `Publier une version (Release) étiquetée v1.0.0 : le lien #ouvrir=${nom} fonctionnera dès la fin du workflow.`,
    ]),
    lienWorkflow,
    lienGuide: Object.freeze({
      libelle: "Suivre le guide de publication (sans terminal)",
      href: URL_GUIDE_PUBLICATION,
    }),
  });
}

/** Un projet de la liste que le coffre n'a pas pu lire : on dit d'attendre, jamais qu'il n'existe pas. */
const textesProjetInjoignable = (nom) =>
  Object.freeze({
    titre: "Ce projet est momentanément injoignable",
    ceQuiVaSePasser:
      `Le projet ${nom} est proposé par ce coffre, mais il n'a pas pu être lu pour l'instant. ` +
      "Aucun coffre n'a été créé et aucune autre adresse n'a été essayée.",
    attendu: "Vérifiez votre connexion, puis ouvrez de nouveau ce projet dans quelques minutes.",
    proprietaire: null,
  });

/**
 * Les textes de l'écran bloquant lorsqu'un lien `#ouvrir=github.com/…` ne mène à aucune
 * distribution vérifiable. Ne recopie jamais une valeur qui n'a pas passé `estUnDepotDeDistribution`.
 *
 * @param {{ depot?: string | null, raison?: string | null }} infos
 */
export function textesApplicationIndisponible({ depot = null, raison = null } = {}) {
  const nom = estUnDepotDeDistribution(depot) ? `github.com/${depot}` : null;
  if (nom !== null && raison === REFUS_DE_PROJET.momentanementInjoignable) {
    return textesProjetInjoignable(nom);
  }
  let ceQuiVaSePasser;
  if (nom !== null && raison === "indisponible") {
    ceQuiVaSePasser =
      `L'application ${nom} n'est pas disponible à cette adresse : aucune distribution publiée ` +
      "n'a été trouvée (dépôt sans distribution, privé, inexistant, ou casse différente sur GitHub). " +
      "Aucun coffre n'a été créé et aucune autre application n'est proposée à sa place.";
  } else if (nom !== null) {
    ceQuiVaSePasser =
      `L'application ${nom} n'est pas disponible à cette adresse : sa distribution n'est pas ` +
      "signée de façon valide par son éditeur. Aucun coffre n'a été créé et aucune autre " +
      "application n'est proposée à sa place.";
  } else {
    ceQuiVaSePasser =
      "Cette adresse ne désigne pas une distribution signée valide : aucune application ne peut " +
      "être ouverte ici. Aucun coffre n'a été créé et aucune autre application n'est proposée à sa place.";
  }
  const attendu =
    nom !== null
      ? "Si vous vouliez ouvrir cette application, vérifiez le lien auprès de son éditeur " +
        "(majuscules et minuscules comprises). Si vous en êtes le propriétaire, suivez les étapes ci-dessous."
      : "Vérifiez le lien auprès de l'éditeur, ou fermez cet onglet.";
  return Object.freeze({
    titre: "Cette application n'est pas disponible",
    ceQuiVaSePasser,
    attendu,
    proprietaire: nom === null ? null : blocProprietaireIndisponible(depot, nom, raison),
  });
}
