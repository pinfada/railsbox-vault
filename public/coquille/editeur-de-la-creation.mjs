// L'AFFICHAGE de l'identité vérifiée de l'éditeur à la création du coffre (#347, ADR 0059 §§ 2, 5).
//
// Scindé de `parcours-de-la-page.mjs` pour le garder sous le seuil d'alerte de taille. Sans lien de
// distribution signée (`distributionCreation === null`), le bloc reste caché et rien ne change pour
// les coffres locaux ou du catalogue (#368).

import { textesEditeurVerifie } from "/src/coquille/creation-epinglage.mjs";
import { conduiteHumaine } from "/src/coquille/conduites-du-parcours.mjs";

const ECRANS_CREATION = Object.freeze(["creer", "choisir"]);

/**
 * Met à jour `#editeur-verifie` (et `#parcours-refus` si la vérification de la distribution a
 * échoué) sur les écrans de création.
 *
 * @param {{ noeud: (id: string) => HTMLElement | null, ecranId: string,
 *           distributionCreation: object | null | undefined, origine: string,
 *           dire: (id: string, texte: string) => void }} entrees
 */
export function afficherEditeurDeCreation(noeud, ecranId, distributionCreation, origine, dire) {
  const bloc = noeud("editeur-verifie");
  if (bloc === null) return;
  const surCreation = ECRANS_CREATION.includes(ecranId);
  if (!surCreation || !distributionCreation) {
    bloc.hidden = true;
    return;
  }
  if (distributionCreation.ok === true) {
    const textes = textesEditeurVerifie({
      depot: distributionCreation.depot,
      idDepot: distributionCreation.idDepot,
      tag: distributionCreation.tag,
      workflow: distributionCreation.workflow,
      origine,
    });
    dire("editeur-verifie-titre", textes.titre);
    dire("editeur-verifie-identite", textes.identite);
    dire("editeur-verifie-publication", textes.publication);
    dire("editeur-verifie-epinglage", textes.epinglage);
    dire("editeur-verifie-origine", textes.origineCoquille);
    bloc.hidden = false;
    return;
  }
  bloc.hidden = true;
  dire("parcours-refus", conduiteHumaine(distributionCreation.code));
}
