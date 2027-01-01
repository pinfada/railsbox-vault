// Le petit contrat entre la coquille et la PAGE DE VIDAGE de l'adresse applicative (#603, ADR 0069).
//
// Il est publié des deux côtés, comme `contrat-de-messages.mjs`, et il en est distinct : la page de
// vidage ne reçoit jamais le port restreint de l'application. La coquille lui transfère un port neuf,
// qui ne sert qu'à une réponse : vide, ou non.

/** La page de vidage, et la réponse qui porte `Clear-Site-Data`. Deux chemins de la coquille de cadre. */
export const CHEMIN_DU_VIDAGE = "/cadre/vidage.html";
export const CHEMIN_DE_L_EFFACEMENT = "/cadre/vider.txt";

/**
 * Ce que l'adresse applicative demande au navigateur d'effacer, et seulement sur le second chemin.
 *
 * Les COOKIES, et rien d'autre. Cette réponse est publique : avec `"storage"`, un simple lien posé sur un
 * autre site effaçait les brouillons d'une application en service (Chromium et WebKit, mesuré). Le script
 * de la page de vidage efface et relit tout le reste ; seul un cookie posé sur un chemin inconnu lui échappe.
 */
export const EFFACEMENT_DEMANDE = '"cookies"';

export const TYPES_DU_VIDAGE = Object.freeze({
  demande: "vault.vidage.demande",
  rendu: "vault.vidage.rendu",
});

/** Le motif d'une réponse qui n'a pas effacé : le site, et non une ancienne application, est en cause. */
export const MOTIF_EFFACEMENT_REFUSE = "effacement-refuse";

/** Le temps laissé à la réponse qui efface, puis à la relecture, dans la page de vidage. */
export const DELAI_DE_L_EFFACEMENT_MS = 4_000;
export const DELAI_DE_RELECTURE_MS = 2_000;

/**
 * La borne de la COQUILLE, sur tout le geste : charger la page, effacer, relire, répondre. Elle vit de
 * ce côté-ci parce que l'autre peut se figer (Firefox, mesuré) ou n'être jamais atteint.
 */
export const DELAI_DU_VIDAGE_MS = 15_000;
