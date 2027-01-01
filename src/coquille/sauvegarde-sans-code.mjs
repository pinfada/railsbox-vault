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

export const TEXTES_DE_LA_SAUVEGARDE_SANS_CODE = Object.freeze({
  recevoir:
    "Avant de sauvegarder, recevez votre code de récupération et vérifiez-le : sur un autre " +
    "appareil, la sauvegarde s'ouvre avec un code.",
  verifier:
    "Avant de sauvegarder, vérifiez le code noté sur votre feuille. Vous pourrez ensuite cliquer sur " +
    "« Sauvegarder mon coffre ».",
  verifie: "Votre code est vérifié. Cliquez sur « Sauvegarder mon coffre ».",
});

const ECRANS_DE_LA_FEUILLE = [
  "code-feuille",
  "code-a-verrouiller",
  "code-a-verifier",
  "code-verifier",
];

/** Ce qu'un écran du code, puis celui de la sauvegarde, dit de celle qui attend ; vide ailleurs. */
export function texteDeLaSauvegardeEnAttente(ecran, codeVerifie) {
  const { recevoir, verifier, verifie } = TEXTES_DE_LA_SAUVEGARDE_SANS_CODE;
  if (ecran === "code-annonce") return recevoir;
  if (ecran === "sauvegarder" && codeVerifie === true) return verifie;
  return ECRANS_DE_LA_FEUILLE.includes(ecran) ? verifier : "";
}
