// VIDER l'adresse applicative avant que naisse un coffre (#603, ADR 0069), côté Worker.
//
// Le Worker tient le verrou du volume et a constaté la place libre ; la page, elle, peut encadrer l'adresse
// applicative. Il lui demande donc de la vider, et n'écrit qu'après avoir lu « vide ». Une réponse absente
// n'existe pas : la page conclut toujours sous sa propre borne, et une page fermée emporte ce Worker.

import { TYPES_PRIVILEGIES } from "./contrat-de-messages.mjs";
import { MOTIF_EFFACEMENT_REFUSE } from "./contrat-du-vidage.mjs";
import { CODES_REFUS_COQUILLE, messageDeRefus } from "./refus-de-coquille.mjs";

/** @param {(type: string) => void} poster */
export function creerLeVidageAvantNaissance(poster) {
  let conclure = null;
  return Object.freeze({
    /** Rend la main quand l'adresse est vide ; sinon, un refus typé, avant toute écriture. */
    async demander() {
      const { vide, motif } = await new Promise((rendre) => {
        conclure = rendre;
        poster(TYPES_PRIVILEGIES.vidageDemande);
      });
      if (vide === true) return;
      const code =
        motif === MOTIF_EFFACEMENT_REFUSE
          ? CODES_REFUS_COQUILLE.effacementNonServi
          : CODES_REFUS_COQUILLE.stockageApplicatifNonVide;
      throw Object.assign(new Error(messageDeRefus(code)), { code });
    },
    /** Dénoue l'attente : ce message passe devant la file, que la création tient. Vrai s'il est le sien. */
    recevoir({ type, message }) {
      if (type !== TYPES_PRIVILEGIES.vidageRendu) return false;
      conclure?.(message);
      conclure = null;
      return true;
    },
  });
}
