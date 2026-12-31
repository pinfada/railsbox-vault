// La POLITIQUE D'IDENTITÉ STRICTE et le PLANCHER SIGNÉ (#347, ADR 0059 §§ 2, 3, 4, 9).
//
// Ce module est PUR : aucune dépendance externe, aucun réseau, aucune horloge, aucun DOM.
//
// ## Égalité stricte, jamais d'expression régulière sur l'identité
//
// L'expérience C-K P2 (ADR 0059, fait 6) a relevé que la politique `subjectAlternativeName` de
// `@sigstore/verify` utilise `signerIdentity.match(policyIdentity)` (expression régulière non
// ancrée où `.` vaut n'importe quel caractère et où un préfixe suffit). Ce module n'emploie aucune
// expression régulière pour comparer l'identité : chaque champ est comparé par ÉGALITÉ STRICTE
// (`===`) contre l'épinglage du coffre.

import { comparerVersions, estUneVersion } from "./dephasage.mjs";
import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

export const EMETTEUR_GITHUB_ACTIONS = "https://token.actions.githubusercontent.com";
export const RUNNER_GITHUB_HEBERGE = "github-hosted";
export const WORKFLOW_APPLICATION_TIERCE = ".github/workflows/ouvrir-dans-un-coffre.yml";
export const WORKFLOW_REFERENCE = ".github/workflows/publication.yml";

export const WORKFLOWS_ADMIS = Object.freeze([WORKFLOW_APPLICATION_TIERCE, WORKFLOW_REFERENCE]);

/** L'identité de publication de l'application de référence (ADR 0059 § 1). */
export const IDENTITE_REFERENCE = Object.freeze({
  depot: "pinfada/railsbox-vault",
  idDepot: "1343699083",
  workflow: WORKFLOW_REFERENCE,
  emetteur: EMETTEUR_GITHUB_ACTIONS,
  runner: RUNNER_GITHUB_HEBERGE,
});

const MOTIF_OWNER = /^[A-Za-z0-9-]{1,39}$/;
const MOTIF_REPO = /^[A-Za-z0-9._-]{1,100}$/;
const MOTIF_ID_DEPOT = /^[1-9][0-9]{0,19}$/;
const MOTIF_TAG = /^v([0-9]+)\.([0-9]+)\.([0-9]+)$/;

/** Vrai ssi `depot` est `<owner>/<repo>` dans la grammaire fermée de l'ADR 0059 § 6. */
export function estUnDepotValide(depot) {
  if (typeof depot !== "string") return false;
  const morceaux = depot.split("/");
  if (morceaux.length !== 2) return false;
  const [owner, repo] = morceaux;
  if (!MOTIF_OWNER.test(owner) || !MOTIF_REPO.test(repo)) return false;
  return repo !== "." && repo !== "..";
}

/** Vrai ssi `idDepot` est un identifiant numérique GitHub (entier décimal non nul en chaîne). */
export function estUnIdentifiantDeDepot(idDepot) {
  return typeof idDepot === "string" && MOTIF_ID_DEPOT.test(idDepot);
}

/** Vrai ssi `tag` est `v<M>.<m>.<p>` et que `<M>.<m>.<p>` est un SemVer 2.0.0 valide. */
export function estUnTagValide(tag) {
  if (typeof tag !== "string" || !MOTIF_TAG.test(tag)) return false;
  return estUneVersion(tag.slice(1));
}

/** Vrai ssi `epinglage` porte les cinq champs attendus et rien hors politique. */
export function formeDeLEpinglage(epinglage) {
  if (epinglage === null || typeof epinglage !== "object") return false;
  return (
    estUnDepotValide(epinglage.depot) &&
    estUnIdentifiantDeDepot(epinglage.idDepot) &&
    WORKFLOWS_ADMIS.includes(epinglage.workflow) &&
    epinglage.emetteur === EMETTEUR_GITHUB_ACTIONS &&
    epinglage.runner === RUNNER_GITHUB_HEBERGE
  );
}

const refuserIdentite = (raison) => Object.freeze({ ok: false, code: C.editeurInattendu, raison });

/**
 * Vérifie par ÉGALITÉ STRICTE champ par champ qu'un certificat OIDC vérifié appartient bien à
 * l'éditeur épinglé, sur l'étiquette attendue, et que la version du descripteur égale `<tag>` sans
 * `v` (ADR 0059 § 2).
 *
 * @param {{ certificat: null | { emetteur?: unknown, runner?: unknown, urlDepot?: unknown,
 *             idDepot?: unknown, reference?: unknown, san?: unknown, buildSignerUri?: unknown },
 *           epinglage: { depot: string, idDepot: string, workflow: string, emetteur: string, runner: string },
 *           tag: string,
 *           versionDescripteur: string }} entree
 * @returns {{ ok: boolean, code: string | null, raison: string | null }}
 */
export function verifierIdentiteEditeur({ certificat, epinglage, tag, versionDescripteur }) {
  if (!formeDeLEpinglage(epinglage)) return refuserIdentite("epinglage-invalide");
  if (!estUnTagValide(tag)) return refuserIdentite("tag-invalide");
  if (certificat === null || typeof certificat !== "object") {
    return refuserIdentite("certificat-absent");
  }
  if (certificat.emetteur !== epinglage.emetteur) return refuserIdentite("emetteur");
  if (certificat.runner !== epinglage.runner) return refuserIdentite("runner");
  const urlAttendue = `https://github.com/${epinglage.depot}`;
  if (certificat.urlDepot !== urlAttendue) return refuserIdentite("urlDepot");
  if (certificat.idDepot !== epinglage.idDepot) return refuserIdentite("idDepot");
  const refAttendue = `refs/tags/${tag}`;
  if (certificat.reference !== refAttendue) return refuserIdentite("reference");
  const uriAttendue = `${urlAttendue}/${epinglage.workflow}@${refAttendue}`;
  if (certificat.san !== uriAttendue) return refuserIdentite("san");
  if (certificat.buildSignerUri !== uriAttendue) return refuserIdentite("buildSignerUri");
  if (versionDescripteur !== tag.slice(1)) return refuserIdentite("version-tag");
  return Object.freeze({ ok: true, code: null, raison: null });
}

/** Maximum monotone de deux planchers SemVer (chacun pouvant être `null`). */
function maximumDePlancher(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return comparerVersions(a, b) >= 0 ? a : b;
}

/**
 * Vérifie une version signée contre le plus haut plancher signé vu (anti-rejeu / révocation par
 * l'auteur, ADR 0059 § 4), et calcule le nouveau plancher monotone.
 *
 * @param {{ version: string, plancherVu?: string | null, plancherDescripteur?: string | null }} entree
 * @returns {{ ok: boolean, code: string | null, raison: string | null, nouveauPlancher: string | null }}
 */
export function verifierPlancherSigne({ version, plancherVu = null, plancherDescripteur = null }) {
  if (!estUneVersion(version)) {
    return Object.freeze({
      ok: false,
      code: C.distributionNonSignee,
      raison: "version-invalide",
      nouveauPlancher: plancherVu,
    });
  }
  if (plancherVu !== null && !estUneVersion(plancherVu)) {
    return Object.freeze({
      ok: false,
      code: C.distributionNonSignee,
      raison: "plancher-invalide",
      nouveauPlancher: null,
    });
  }
  if (plancherDescripteur !== null && !estUneVersion(plancherDescripteur)) {
    return Object.freeze({
      ok: false,
      code: C.distributionNonSignee,
      raison: "plancher-invalide",
      nouveauPlancher: plancherVu,
    });
  }
  const plancherEffectif = maximumDePlancher(plancherVu, plancherDescripteur);
  if (plancherEffectif !== null && comparerVersions(version, plancherEffectif) < 0) {
    return Object.freeze({
      ok: false,
      code: C.applicationAnterieure,
      raison: "version-sous-plancher",
      nouveauPlancher: plancherEffectif,
    });
  }
  return Object.freeze({
    ok: true,
    code: null,
    raison: null,
    nouveauPlancher: plancherEffectif,
  });
}
