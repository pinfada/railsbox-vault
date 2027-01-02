// Les BLOCS que l'écran courant montre, selon le coffre, le relevé et le cadre. Une décision pure.

import { courtierSansReponse, gestesDAbri } from "/src/coquille/accueil-de-la-mise-a-jour.mjs";
import { ECRANS } from "/src/coquille/parcours.mjs";

/**
 * @param {{ ecranId: string, observation: object, rapport: object, passkeyConnue: boolean,
 *           demarrageEnCours: boolean }} vu
 * @returns {string[]} les blocs à montrer
 */
export function blocsDeLEcran({ ecranId, observation, rapport, passkeyConnue, demarrageEnCours }) {
  const moyens = observation.moyens;
  // Sous un refus à l'étape 4, la personne met son coffre à l'abri là où elle est : la conduite
  // nomme « sauvegarder » et « verrouiller », l'étape les OFFRE (#252 ; #250).
  const abri = ecranId === "travailler" ? gestesDAbri(rapport) : [];
  return [...ECRANS[ecranId].blocs, ...abri].filter((bloc) => {
    // Aucun démarrage offert avant la réponse du courtier (#640) ; celui qui court garde sa progression.
    if (bloc === "application" && courtierSansReponse(rapport)) return demarrageEnCours;
    if (ecranId === "rouvrir" && bloc === "phrase") return moyens.includes("phrase");
    // L'annonce n'offre de revenir, et de faire de la place par la révocation, qu'à un coffre qui
    // porte déjà un code : celui où l'on est venu dire « je n'ai plus cette feuille » (#239).
    if (ecranId === "code-annonce" && (bloc === "feuille-revenir" || bloc === "revocation")) {
      return (observation.nombreDeCodes ?? 0) > 0;
    }
    if (bloc === "perdu") return moyens.includes("recuperation");
    if (bloc === "retirer-codes") return (observation.nombreDeCodes ?? 0) >= 2;
    if (bloc === "passkey") {
      return ecranId === "choisir" ? passkeyConnue : moyens.includes("webauthn-prf");
    }
    if (bloc === "ajouter-phrase") return !moyens.includes("phrase");
    if (bloc === "ajouter-passkey") return passkeyConnue && !moyens.includes("webauthn-prf");
    return true;
  });
}
