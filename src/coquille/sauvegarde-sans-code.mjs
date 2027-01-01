// Ce qu'une personne lit quand elle demande une sauvegarde sans code de récupération vérifié (#609).
//
// Les conduites sont un FRAGMENT de la table de `conduites-du-parcours.mjs`, comme celles de
// l'installation : le cliquet les lit à travers elle.

import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

/** @param {Record<string, string>} K les classes de conduite */
export function conduitesDeLaSauvegarde(K) {
  return {
    [C.applicationNonInstallee]: [
      K.recommencer,
      "Il n'y a encore rien à sauvegarder : démarrez l'application une première fois.",
    ],
    [C.sauvegardeSansCode]: [
      K.autre,
      "Votre coffre n'a pas encore été sauvegardé. Recevez un code de récupération, puis ouvrez le " +
        "coffre avec ce code : la sauvegarde sera alors possible.",
    ],
  };
}

/** Comment la sauvegarde demandée suivra la vérification : d'elle-même, ou par un nouveau clic. */
export const SUITES_DE_LA_SAUVEGARDE = Object.freeze({
  automatique: "automatique",
  manuelle: "manuelle",
});

export const TEXTES_DE_LA_SAUVEGARDE_SANS_CODE = Object.freeze({
  recevoir:
    "Avant de sauvegarder, recevez votre code de récupération et vérifiez-le : sur un autre " +
    "appareil, la sauvegarde s'ouvre avec un code.",
  verifier: "Avant de sauvegarder, vérifiez le code noté sur votre feuille.",
  automatique: "La sauvegarde se fera ensuite d'elle-même.",
  manuelle: "Après la vérification, cliquez sur « Sauvegarder mon coffre ».",
  abandonnee:
    "Votre coffre est ouvert. La sauvegarde n'a pas été faite : votre code de récupération n'est pas " +
    "encore vérifié.",
});

const ECRANS_DE_LA_FEUILLE = [
  "code-feuille",
  "code-a-verrouiller",
  "code-a-verifier",
  "code-verifier",
];

/** Ce qu'un écran du code dit de la sauvegarde qui attend ; vide partout ailleurs. */
export function texteDeLaSauvegardeEnAttente(suite, ecran) {
  const T = TEXTES_DE_LA_SAUVEGARDE_SANS_CODE;
  if (!Object.hasOwn(SUITES_DE_LA_SAUVEGARDE, suite ?? "")) return "";
  if (ecran === "code-annonce") return `${T.recevoir} ${T[suite]}`;
  return ECRANS_DE_LA_FEUILLE.includes(ecran) ? `${T.verifier} ${T[suite]}` : "";
}
