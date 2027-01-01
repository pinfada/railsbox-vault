// Essai #597 : de ce que la personne tape à un dépôt que l'atelier accepterait de fabriquer.
//
// Tout est lu sur les adresses publiques de GitHub, SANS jeton, comme le ferait un visiteur. Rien
// ici n'entre dans le produit : c'est l'essai de l'ADR 0067.

import { estUnDepotDeDistribution } from "../../src/coquille/lien-distribution.mjs";

const API = "https://api.github.com";
const TAILLE_MAX_KIO = 200 * 1024;
const LICENCES_ADMISES = Object.freeze(
  new Set([
    "MIT",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "MPL-2.0",
    "GPL-2.0",
    "GPL-3.0",
    "LGPL-2.1",
    "LGPL-3.0",
    "AGPL-3.0",
    "Unlicense",
  ]),
);

const refuser = (raison) => Object.freeze({ ok: false, raison });

/** Lit `https://github.com/compte/depot/…`, `github.com/compte/depot` ou `compte/depot`. */
export function lireLaDesignation(texte) {
  if (typeof texte !== "string") return refuser("adresse-illisible");
  const sansHote = texte
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(www\.)?github\.com\//i, "");
  const [compte, nom = ""] = sansHote.split(/[?#]/)[0].split("/");
  const depot = `${compte}/${nom.replace(/\.git$/i, "")}`;
  return estUnDepotDeDistribution(depot)
    ? Object.freeze({ ok: true, depot })
    : refuser("adresse-illisible");
}

/** L'identité de l'application, tirée du numéro du dépôt : un dépôt recréé en reçoit une autre. */
export const identifiantDeLaSource = (idDepot) => `gh-${idDepot}`;

function raisonDuStatut(statut) {
  if (statut === 404) return "introuvable-ou-prive";
  if (statut === 403 || statut === 429) return "github-demande-d-attendre";
  return "github-indisponible";
}

/**
 * Examine le dépôt désigné. La révision vient TOUJOURS d'ici, jamais du demandeur : GitHub sert
 * aussi, à l'adresse d'un dépôt, les commits qui ne vivent que dans ses fourches.
 *
 * `branche` n'existe que pour l'essai : notre fixture n'a pas de dépôt à elle.
 */
export async function examinerLeDepot({ depot, branche, recuperer = globalThis.fetch }) {
  const fiche = await recuperer(`${API}/repos/${depot}`);
  if (!fiche.ok) return refuser(raisonDuStatut(fiche.status));
  const { id, full_name: nom, default_branch: parDefaut, license, size } = await fiche.json();
  if (size > TAILLE_MAX_KIO) return refuser("trop-gros");
  const licence = license?.spdx_id ?? null;
  if (!LICENCES_ADMISES.has(licence)) return refuser("licence-absente-ou-inconnue");

  const reference = branche ?? parDefaut;
  const tete = await recuperer(`${API}/repos/${nom}/commits/${encodeURIComponent(reference)}`);
  if (!tete.ok) return refuser(raisonDuStatut(tete.status));
  const { sha: commit } = await tete.json();

  const verrou = await recuperer(`https://raw.githubusercontent.com/${nom}/${commit}/Gemfile.lock`);
  if (!verrou.ok || !/^ {4}rails \(/m.test(await verrou.text())) return refuser("pas-rails");
  return Object.freeze({ ok: true, depot: nom, idDepot: String(id), commit, licence });
}
