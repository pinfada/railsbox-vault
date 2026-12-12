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
import { unSujetNommeCesOctets } from "./distribution-signee.mjs";
import {
  EMETTEUR_GITHUB_ACTIONS,
  IDENTITE_REFERENCE,
  RUNNER_GITHUB_HEBERGE,
  estUnDepotValide,
  estUnIdentifiantDeDepot,
  estUnTagValide,
  verifierIdentiteEditeur,
  verifierPlancherSigne,
  WORKFLOWS_ADMIS,
} from "./identite-editeur.mjs";
import { resoudreFragment } from "./lien-distribution.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";
import { verifierBundleSigstore } from "./verificateur-sigstore.mjs";
import { estUneVersion } from "./dephasage.mjs";

/** Champ du message `inventaireReponse` qui porte l'identité vérifiée (ou le refus) à la création. */
export const CHAMP_DISTRIBUTION_CREATION = "distributionCreation";

const refusCreation = (code, raison) => Object.freeze({ present: true, ok: false, code, raison });

async function chargerRacine(racine) {
  try {
    return typeof racine === "function" ? await racine() : racine;
  } catch {
    return null;
  }
}

function verifierIdentiteEtPlancherCreation({ crypto, lu, resolu }) {
  const idDepot = crypto.certificat?.idDepot;
  if (!estUnIdentifiantDeDepot(idDepot)) {
    return refusCreation(C.editeurInattendu, "idDepot");
  }
  if (
    resolu.lien.depot === IDENTITE_REFERENCE.depot &&
    IDENTITE_REFERENCE.idDepot &&
    idDepot !== IDENTITE_REFERENCE.idDepot
  ) {
    return refusCreation(C.editeurInattendu, "idDepot");
  }
  const epinglage = Object.freeze({
    depot: resolu.lien.depot,
    idDepot,
    workflow: resolu.lien.workflow,
    emetteur: EMETTEUR_GITHUB_ACTIONS,
    runner: RUNNER_GITHUB_HEBERGE,
  });
  const tag = lu.tag;
  const version = lu.descripteur.application.version;
  const identite = verifierIdentiteEditeur({
    certificat: crypto.certificat,
    epinglage,
    tag,
    versionDescripteur: version,
  });
  if (!identite.ok) return refusCreation(identite.code, identite.raison);
  const plancher = verifierPlancherSigne({
    version,
    plancherVu: null,
    plancherDescripteur: lu.descripteur.plancher ?? null,
  });
  if (!plancher.ok) return refusCreation(plancher.code, plancher.raison);
  return Object.freeze({
    present: true,
    ok: true,
    epinglage,
    tag,
    version,
    plancherSigne: plancher.nouveauPlancher,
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
export async function verifierDistributionPourCreation({
  fragment = "",
  recuperer = globalThis.fetch,
  racine = chargerLaRacine,
  verifierBundle = verifierBundleSigstore,
  origine = globalThis.location?.origin ?? null,
} = {}) {
  const resolu = resoudreFragment(fragment);
  if (resolu.mode === "defaut" || resolu.mode === "catalogue") {
    return Object.freeze({ present: false });
  }
  if (resolu.mode === "refus") {
    return refusCreation(C.distributionNonSignee, "lien-invalide");
  }
  const lu = await lireLeDescripteur({ recuperer, fragment, distribution: true, origine });
  if (!lu.present) {
    return refusCreation(C.distributionNonSignee, "descripteur-indisponible");
  }
  if (!(lu.octets instanceof Uint8Array) || lu.bundle === null || typeof lu.bundle !== "object") {
    return refusCreation(C.distributionNonSignee, "bundle-absent");
  }
  const racineChargee = await chargerRacine(racine);
  if (racineChargee === null) {
    return refusCreation(C.distributionNonSignee, "racine-illisible");
  }
  const crypto = await verifierBundle({ bundle: lu.bundle, racine: racineChargee });
  if (!crypto.ok) return refusCreation(crypto.code, crypto.raison);
  if (!(await unSujetNommeCesOctets(crypto.sujets, lu.octets))) {
    return refusCreation(C.distributionNonSignee, "sujet-absent");
  }
  return verifierIdentiteEtPlancherCreation({ crypto, lu, resolu });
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
  const resultat = await rangerLEpinglage({
    magasin,
    cleDeVolume,
    epinglage: creation.epinglage,
    plancherSigne: creation.plancherSigne ?? null,
    maintenant,
  });
  if (resultat !== "range") {
    throw Object.assign(
      new Error(`Échec de l'écriture locale de l'épinglage éditeur (${resultat}).`),
      {
        code: C.gesteRompu,
      },
    );
  }
  return Object.freeze({
    scelle: true,
    epinglage: creation.epinglage,
    plancherSigne: creation.plancherSigne ?? null,
  });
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
