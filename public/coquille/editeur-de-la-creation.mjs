// L'AFFICHAGE de l'identité vérifiée de l'éditeur à la création du coffre (#347, ADR 0059 §§ 2, 5).
//
// Scindé de `parcours-de-la-page.mjs` pour le garder sous le seuil d'alerte de taille. Sans lien de
// distribution signée (`distributionCreation === null`), le bloc reste caché et rien ne change pour
// les coffres locaux ou du catalogue (#368).

import {
  textesApplicationIndisponible,
  textesEditeurVerifie,
} from "/src/coquille/creation-epinglage.mjs";
import { MESSAGES } from "/src/coquille/parcours.mjs";

const ECRANS_CREATION = Object.freeze(["creer", "choisir"]);

function afficherProprietaireIndisponible(noeud, proprietaire, dire) {
  const bloc = noeud("proprietaire-indisponible");
  if (bloc === null) return;
  if (proprietaire === null) {
    bloc.hidden = true;
    return;
  }
  dire("proprietaire-indisponible-titre", proprietaire.titre);
  dire("proprietaire-indisponible-diagnostic", proprietaire.diagnostic);
  const liste = noeud("proprietaire-indisponible-etapes");
  if (liste !== null) {
    const doc = liste.ownerDocument;
    liste.replaceChildren(
      ...proprietaire.etapes.map((texte) => {
        const item = doc.createElement("li");
        item.textContent = texte;
        return item;
      }),
    );
  }
  const workflow = noeud("proprietaire-indisponible-workflow");
  if (workflow !== null) {
    workflow.textContent = proprietaire.lienWorkflow.libelle;
    workflow.href = proprietaire.lienWorkflow.href;
  }
  const guide = noeud("proprietaire-indisponible-guide");
  if (guide !== null) {
    guide.textContent = proprietaire.lienGuide.libelle;
    guide.href = proprietaire.lienGuide.href;
  }
  bloc.hidden = false;
}

/**
 * Met à jour `#editeur-verifie` sur les écrans de création, ou remplit l'écran bloquant
 * `application-indisponible` lorsqu'un lien `#ouvrir=github.com/…` échoue (sans proposer de créer
 * une autre application ni afficher le refus de mise à jour d'un coffre existant).
 *
 * @param {{ noeud: (id: string) => HTMLElement | null, ecranId: string,
 *           distributionCreation: object | null | undefined, origine: string,
 *           dire: (id: string, texte: string) => void }} entrees
 */
export function afficherEditeurDeCreation(noeud, ecranId, distributionCreation, origine, dire) {
  const bloc = noeud("editeur-verifie");
  if (ecranId === "application-indisponible" && distributionCreation?.ok === false) {
    if (bloc !== null) bloc.hidden = true;
    const textes = textesApplicationIndisponible(distributionCreation);
    dire("parcours-titre", textes.titre);
    dire("parcours-ce-qui-va-se-passer", textes.ceQuiVaSePasser);
    dire("parcours-attendu", MESSAGES.attendu(textes.attendu));
    dire("parcours-refus", "");
    afficherProprietaireIndisponible(noeud, textes.proprietaire, dire);
    return;
  }
  afficherProprietaireIndisponible(noeud, null, dire);
  if (bloc === null) return;
  const surCreation = ECRANS_CREATION.includes(ecranId);
  if (!surCreation || !distributionCreation || distributionCreation.ok !== true) {
    bloc.hidden = true;
    return;
  }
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
}
