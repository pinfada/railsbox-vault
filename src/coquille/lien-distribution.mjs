// Le SCHÉMA D'URL et le PARSEUR PUR d'une distribution signée (#347, tranche 4 ; ADR 0059 § 6 & Annexe B).
//
// Format admis dans le fragment de la coquille (jamais en chaîne de requête) :
//
//     #ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]
//
// ## Grammaire fermée, sans écho
//
// Seules deux clés sont admises : `ouvrir` (obligatoire) et `tag` (facultatif). Toute clé inconnue,
// clé répétée, encodage `%`, caractère blanc ou de contrôle, hôte autre que `github.com/`, dépôt hors
// grammaire ou étiquette hors `^v[0-9]+\.[0-9]+\.[0-9]+$` est REFUSÉ sans requête réseau et sans
// jamais recopier la valeur refusée dans le verdict.
//
// Le workflow, l'émetteur, le runner et l'origine de téléchargement ne sont JAMAIS choisis par le lien :
// le produit les fixe (`workflowPourLeDepot`, `PREFIXE_RELAIS_DISTRIBUTION`).

import {
  IDENTITE_REFERENCE,
  WORKFLOW_APPLICATION_TIERCE,
  WORKFLOW_REFERENCE,
  estUnDepotValide,
  estUnTagValide,
} from "./identite-editeur.mjs";

export const HOTE_DISTRIBUTION_ADMIS = "github.com/";
export const PREFIXE_RELAIS_DISTRIBUTION = "/distributions/github.com/";

const MOTIF_CATALOGUE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// Repère aussi les formes rejetées par le parseur, pour qu'elles ne basculent pas vers le coffre local.
const MOTIF_ADRESSE_DISTRIBUTION =
  /^ouvrir=(?:(?:https?:)?\/\/|[a-z0-9-]+(?:\.[a-z0-9-]+)+[/\\%])/i;

function contientCaractereInterdit(texte) {
  if (/\s/.test(texte)) return true;
  for (let i = 0; i < texte.length; i += 1) {
    const code = texte.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Vrai ssi `owner` est un nom de propriétaire GitHub valide ET un label DNS valide (sans tiret de bord). */
export function estUnProprietaireValide(owner) {
  return (
    typeof owner === "string" &&
    /^[A-Za-z0-9-]{1,39}$/.test(owner) &&
    !owner.startsWith("-") &&
    !owner.endsWith("-")
  );
}

/** Vrai ssi `depot` est `<owner>/<repo>` dans la grammaire fermée, avec un label DNS `<owner>` valide. */
export function estUnDepotDeDistribution(depot) {
  if (!estUnDepotValide(depot)) return false;
  const [owner] = depot.split("/");
  return estUnProprietaireValide(owner);
}

/** Le workflow fixé par le produit pour ce dépôt : jamais choisi par le lien (ADR 0059 § 2). */
export function workflowPourLeDepot(depot) {
  return depot === IDENTITE_REFERENCE.depot ? WORKFLOW_REFERENCE : WORKFLOW_APPLICATION_TIERCE;
}

/** Le préfixe du relais de même origine pour `<owner>/<repo>`, ou `null` si le dépôt est invalide. */
export function prefixeDuRelais(depot) {
  return estUnDepotDeDistribution(depot) ? `${PREFIXE_RELAIS_DISTRIBUTION}${depot}/` : null;
}

/** Vrai ssi `valeur` est exactement `/distributions/github.com/<owner>/<repo>/` (sans `%` ni `..`). */
export function estUnPrefixeDeDistribution(valeur) {
  if (typeof valeur !== "string") return false;
  if (!valeur.startsWith(PREFIXE_RELAIS_DISTRIBUTION) || !valeur.endsWith("/")) return false;
  if (valeur.includes("%")) return false;
  const depot = valeur.slice(PREFIXE_RELAIS_DISTRIBUTION.length, -1);
  return estUnDepotDeDistribution(depot);
}

const refusLien = (raison) => Object.freeze({ ok: false, present: true, lien: null, raison });

/**
 * Parse STRICTEMENT un fragment `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` selon la grammaire
 * fermée de l'ADR 0059 § 6. Ne recopie JAMAIS la valeur reçue dans le refus.
 *
 * @param {unknown} hash
 * @returns {{ ok: true, present: false, lien: null, raison: null }
 *   | { ok: true, present: true, lien: object, raison: null }
 *   | { ok: false, present: true, lien: null, raison: string }}
 */
export function analyserLienDeDistribution(hash) {
  if (typeof hash !== "string") {
    return Object.freeze({ ok: true, present: false, lien: null, raison: null });
  }
  const contenu = hash.startsWith("#") ? hash.slice(1) : hash;
  if (contenu === "") {
    return Object.freeze({ ok: true, present: false, lien: null, raison: null });
  }
  if (contenu.includes("%")) return refusLien("encodage-interdit");
  if (contientCaractereInterdit(contenu)) return refusLien("caracteres-interdits");
  const paires = contenu.split("&");
  const champs = new Map();
  for (const paire of paires) {
    if (paire === "") return refusLien("syntaxe-invalide");
    const egal = paire.indexOf("=");
    if (egal <= 0) return refusLien("syntaxe-invalide");
    const cle = paire.slice(0, egal);
    const valeur = paire.slice(egal + 1);
    if (cle !== "ouvrir" && cle !== "tag") return refusLien("cle-inconnue");
    if (champs.has(cle)) return refusLien("cle-repetee");
    champs.set(cle, valeur);
  }
  if (!champs.has("ouvrir")) return refusLien("ouvrir-absent");
  const ouvrir = champs.get("ouvrir");
  if (!ouvrir.startsWith(HOTE_DISTRIBUTION_ADMIS)) return refusLien("hote-invalide");
  const depot = ouvrir.slice(HOTE_DISTRIBUTION_ADMIS.length);
  if (!estUnDepotDeDistribution(depot)) return refusLien("depot-invalide");
  const tag = champs.has("tag") ? champs.get("tag") : null;
  if (tag !== null && !estUnTagValide(tag)) return refusLien("tag-invalide");
  const [owner, repo] = depot.split("/");
  const prefixeRelais = `${PREFIXE_RELAIS_DISTRIBUTION}${depot}/`;
  return Object.freeze({
    ok: true,
    present: true,
    lien: Object.freeze({
      depot,
      owner,
      repo,
      tag,
      workflow: workflowPourLeDepot(depot),
      prefixeRelais,
      adresseDescripteur: `${prefixeRelais}application.json`,
      adresseBundle: `${prefixeRelais}application.json.sigstore.json`,
      adresseLatest: `${prefixeRelais}latest.json`,
    }),
    raison: null,
  });
}

function estUnIdCatalogue(id) {
  return typeof id === "string" && MOTIF_CATALOGUE.test(id) && !id.includes("..");
}

function estTentativeDeDistribution(contenu) {
  return contenu
    .split("&")
    .some((paire) => paire.startsWith("tag=") || MOTIF_ADRESSE_DISTRIBUTION.test(paire));
}

/**
 * Résout `location.hash` en distinguant les quatre cas du produit sans casser `#ouvrir=<id>` (#368) :
 *  - `{ mode: "defaut" }` : aucun fragment, fragment hors distribution/catalogue ;
 *  - `{ mode: "catalogue", id }` : application du catalogue local `#ouvrir=<id>` (#368) ;
 *  - `{ mode: "distribution", lien }` : distribution signée `#ouvrir=github.com/<owner>/<repo>[&tag=vX.Y.Z]` ;
 *  - `{ mode: "refus", raison }` : lien de distribution mal formé (refus fermé, sans réseau ni écho).
 *
 * @param {unknown} hash
 */
export function resoudreFragment(hash) {
  if (typeof hash !== "string") return Object.freeze({ mode: "defaut" });
  const contenu = hash.startsWith("#") ? hash.slice(1) : hash;
  if (contenu === "") return Object.freeze({ mode: "defaut" });
  if (contenu.startsWith("ouvrir=")) {
    const brut = contenu.slice("ouvrir=".length);
    if (estUnIdCatalogue(brut)) return Object.freeze({ mode: "catalogue", id: brut });
  }
  if (!estTentativeDeDistribution(contenu)) return Object.freeze({ mode: "defaut" });
  const analyse = analyserLienDeDistribution(hash);
  return analyse.ok
    ? Object.freeze({ mode: "distribution", lien: analyse.lien })
    : Object.freeze({ mode: "refus", raison: analyse.raison });
}

/**
 * Vrai ssi la coquille doit effacer ce fragment de l'URL (`history.replaceState`) après l'avoir lu :
 * exigé pour les liens de distribution signée (ADR 0059 § 6), jamais pour le catalogue `#ouvrir=<id>`.
 *
 * @param {unknown} hash
 */
export function fragmentAEffacer(hash) {
  const resolu = resoudreFragment(hash);
  return resolu.mode === "distribution" || resolu.mode === "refus";
}
