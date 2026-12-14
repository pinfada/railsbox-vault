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
import { resoudreFragment } from "./lien-distribution.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";
import { verifierBundleSigstore } from "./verificateur-sigstore.mjs";
import { estUneVersion } from "./dephasage.mjs";

/** Champ du message `inventaireReponse` qui porte l'identité vérifiée (ou le refus) à la création. */
export const CHAMP_DISTRIBUTION_CREATION = "distributionCreation";

const refusCreation = (code, raison) => Object.freeze({ present: true, ok: false, code, raison });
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

async function verifierIdentiteEtPlancherCreation({ crypto, lu, resolu, racine }) {
  const { depot, workflow } = resolu.lien;
  const epinglage = Object.freeze({
    depot,
    idDepot:
      depot === IDENTITE_REFERENCE.depot ? IDENTITE_REFERENCE.idDepot : crypto.certificat?.idDepot,
    workflow,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  });
  const verdict = await verifierDistributionSignee(
    { bundle: lu.bundle, octets: lu.octets, racine, epinglage, tag: lu.tag },
    // L'identifiant du dépôt tiers vient du certificat que cet appel vient de vérifier.
    { verifierBundle: async () => crypto },
  );
  if (!verdict.ok) {
    const raison = verdict.raison === "epinglage-invalide" ? "idDepot" : verdict.raison;
    return refusCreation(verdict.code, raison);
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
 *           origine?: string | null }} [options]
 */
export async function verifierDistributionPourCreation(options = {}) {
  const { creation, lu } = await lireLaDistributionPourCreation(options);
  if (creation.ok === true) {
    lecturesVerifiees.set(creation, { fragment: options.fragment, lu });
  }
  return creation;
}

/** Lecture et vérification indépendantes, y compris dans le Worker de préchargement. */
export async function lireLaDistributionPourCreation({
  fragment = "",
  recuperer = globalThis.fetch,
  racine = chargerLaRacine,
  verifierBundle = verifierBundleSigstore,
  origine = globalThis.location?.origin ?? null,
} = {}) {
  const resolu = resoudreFragment(fragment);
  if (resolu.mode === "defaut" || resolu.mode === "catalogue") {
    return { creation: Object.freeze({ present: false }) };
  }
  if (resolu.mode === "refus") {
    return { creation: refusCreation(C.distributionNonSignee, "lien-invalide") };
  }
  const lu = await lireLeDescripteur({ recuperer, fragment, distribution: true, origine });
  if (!lu.present) {
    return { creation: refusCreation(C.distributionNonSignee, "descripteur-indisponible") };
  }
  if (!(lu.octets instanceof Uint8Array) || lu.bundle === null || typeof lu.bundle !== "object") {
    return { creation: refusCreation(C.distributionNonSignee, "bundle-absent") };
  }
  const racineChargee = await chargerRacine(racine);
  if (racineChargee === null) {
    return { creation: refusCreation(C.distributionNonSignee, "racine-illisible") };
  }
  const crypto = await verifierBundle({ bundle: lu.bundle, racine: racineChargee });
  if (!crypto.ok) return { creation: refusCreation(crypto.code, crypto.raison) };
  const creation = await verifierIdentiteEtPlancherCreation({
    crypto,
    lu,
    resolu,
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
    return Object.freeze({
      ok: false,
      code: typeof creation.code === "string" ? creation.code : C.distributionNonSignee,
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
    return typeof brut.code === "string" ? Object.freeze({ ok: false, code: brut.code }) : null;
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
