// Les PROJETS PROPOSÉS par le coffre (#621 ; ADR 0067, décisions 1 et 4).
//
// La liste est un fichier de la coquille, publié et épinglé avec elle. Elle ne vient jamais du réseau ni
// de l'application. Une entrée porte deux valeurs : le nom et le numéro du dépôt GitHub qui publie.
//
// Elle sert à la CRÉATION d'un coffre, et à rien d'autre : un coffre déjà créé garde son épinglage scellé.
//
// Ce module est PUR. L'écran emploie `lireLAdresseDuProjet`, puis ouvre le `fragment` rendu ;
// `creation-epinglage.mjs` emploie `projetPropose` pour le numéro attendu.

import { IDENTITE_REFERENCE, estUnIdentifiantDeDepot } from "./identite-editeur.mjs";
import { HOTE_DISTRIBUTION_ADMIS, estUnDepotDeDistribution } from "./lien-distribution.mjs";

/** Les refus propres aux projets. Une panne n'est jamais dite comme une absence de la liste. */
export const REFUS_DE_PROJET = Object.freeze({
  /** Le texte collé n'est pas l'adresse d'un dépôt GitHub. */
  adresseNonReconnue: "adresse-non-reconnue",
  /** Le dépôt est bien désigné, mais la liste ne le contient pas. */
  pasEncorePropose: "pas-encore-propose",
  /** Le projet est dans la liste, mais le coffre n'a pas pu le lire (rendu par la création). */
  momentanementInjoignable: "momentanement-injoignable",
});

const memeNom = (un, autre) => un.toLowerCase() === autre.toLowerCase();

/**
 * Valide et gèle une liste de projets, ou lève : un nom `compte/depot`, un numéro entier positif écrit en
 * chaîne comme dans le certificat, et ni nom ni numéro répété (les majuscules ne distinguent pas deux noms).
 * La distribution de référence n'y entre pas : sa création suit ses propres règles.
 *
 * @param {{ depot: string, idDepot: string }[]} entrees `depot` s'écrit avec les majuscules de GitHub : la
 *   signature est ensuite comparée à ce nom exact.
 */
export function declarerLesProjets(entrees) {
  const projets = [];
  for (const { depot, idDepot } of entrees) {
    if (!estUnDepotDeDistribution(depot)) {
      throw new Error("Projet proposé : nom de dépôt invalide.");
    }
    if (!estUnIdentifiantDeDepot(idDepot)) {
      throw new Error(`Projet proposé ${depot} : numéro de dépôt invalide.`);
    }
    if (memeNom(depot, IDENTITE_REFERENCE.depot)) {
      throw new Error("Projet proposé : la distribution de référence n'entre pas dans la liste.");
    }
    if (projets.some((vu) => memeNom(vu.depot, depot) || vu.idDepot === idDepot)) {
      throw new Error(`Projet proposé ${depot} : nom ou numéro déjà présent.`);
    }
    projets.push(Object.freeze({ depot, idDepot }));
  }
  return Object.freeze(projets);
}

/** La liste publiée. Vide tant que le propriétaire n'a pas choisi son projet (ADR 0067, décision 1). */
export const PROJETS_PROPOSES = declarerLesProjets([]);

/** Le projet de la liste qui porte ce nom, sans tenir compte des majuscules, ou `null`. */
export function projetPropose(depot, projets = PROJETS_PROPOSES) {
  return projets.find((projet) => memeNom(projet.depot, depot)) ?? null;
}

/** Le lien direct du projet, sous le nom écrit dans la liste. */
export function fragmentDuProjet({ depot }, tag = null) {
  return `#ouvrir=${HOTE_DISTRIBUTION_ADMIS}${depot}${tag === null ? "" : `&tag=${tag}`}`;
}

// L'hôte est facultatif (`compte/depot` suffit) ; ce qui suit le dépôt (`/tree/main`, `?tab=`, `#readme`)
// est ignoré. Un autre hôte ne passe pas : un nom de compte n'admet ni point ni deux-points.
const MOTIF_ADRESSE =
  /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([^/?#]+)\/([^/?#]+?)(?:\.git)?(?:[/?#]|$)/i;

/**
 * Lit l'adresse collée par la personne et rend le projet de la liste, ou un refus. Ne demande rien au
 * réseau, et ne recopie jamais le texte reçu.
 *
 * @param {unknown} adresse `https://github.com/compte/depot`, `github.com/compte/depot` ou `compte/depot`.
 * @param {readonly { depot: string, idDepot: string }[]} [projets] pour les épreuves ; le produit n'en passe aucun.
 * @returns {{ ok: true, projet: { depot: string, idDepot: string }, fragment: string }
 *   | { ok: false, raison: string }} `fragment` : le lien `#ouvrir=` à ouvrir ; `raison` : `REFUS_DE_PROJET`.
 */
export function lireLAdresseDuProjet(adresse, projets = PROJETS_PROPOSES) {
  const lue = typeof adresse === "string" ? MOTIF_ADRESSE.exec(adresse.trim()) : null;
  const depot = lue === null ? null : `${lue[1]}/${lue[2]}`;
  if (!estUnDepotDeDistribution(depot)) {
    return Object.freeze({ ok: false, raison: REFUS_DE_PROJET.adresseNonReconnue });
  }
  const projet = projetPropose(depot, projets);
  if (projet === null) {
    return Object.freeze({ ok: false, raison: REFUS_DE_PROJET.pasEncorePropose });
  }
  return Object.freeze({ ok: true, projet, fragment: fragmentDuProjet(projet) });
}
