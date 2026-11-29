import { trameDesParametres } from "/src/vm/parametres-applicatifs.mjs";

/** Saisie locale à la coquille : aucune valeur ne rejoint le relevé public ni le document applicatif. */
export function creerSaisieParametres({ document, envoyer }) {
  let ouverte = null;

  function fermer(annule) {
    if (ouverte === null) return;
    const { dialogue, champs, id } = ouverte;
    ouverte = null;
    const valeurs = annule
      ? null
      : Object.fromEntries(champs.map(({ nom, champ }) => [nom, champ.value]));
    for (const { champ } of champs) champ.value = "";
    dialogue.close();
    dialogue.remove();
    try {
      envoyer({ id, ...(annule ? { annule: true } : { valeurs }) });
    } catch {
      // Le Worker peut déjà être fermé ; les champs ont été effacés avant l'envoi.
    }
  }

  return {
    demander({ id, noms }) {
      if (
        ouverte !== null ||
        typeof id !== "string" ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
        !Array.isArray(noms) ||
        noms.length === 0
      )
        return false;
      try {
        trameDesParametres(Object.fromEntries(noms.map((nom) => [nom, ""])), noms);
      } catch {
        return false;
      }
      const dialogue = document.createElement("dialog");
      dialogue.className = "dialogue-parametres";
      dialogue.setAttribute("aria-labelledby", "titre-parametres-applicatifs");
      const formulaire = document.createElement("form");
      const titre = document.createElement("h2");
      titre.id = "titre-parametres-applicatifs";
      titre.textContent = "Configurer l’application";
      const explication = document.createElement("p");
      explication.textContent =
        "Cette application a besoin de ces informations pour démarrer. Elles restent dans votre coffre.";
      formulaire.append(titre, explication);
      const champs = noms.map((nom, index) => {
        const etiquette = document.createElement("label");
        const champ = document.createElement("input");
        champ.id = `parametre-applicatif-${index}`;
        champ.type = "password";
        champ.required = true;
        champ.autocomplete = "off";
        etiquette.htmlFor = champ.id;
        etiquette.textContent = nom;
        formulaire.append(etiquette, champ);
        return { nom, champ };
      });
      const actions = document.createElement("div");
      actions.className = "dialogue-parametres-actions";
      const annuler = document.createElement("button");
      annuler.type = "button";
      annuler.textContent = "Annuler";
      annuler.addEventListener("click", () => fermer(true));
      const valider = document.createElement("button");
      valider.type = "submit";
      valider.textContent = "Continuer";
      actions.append(annuler, valider);
      formulaire.append(actions);
      formulaire.addEventListener("submit", (evenement) => {
        evenement.preventDefault();
        fermer(false);
      });
      dialogue.addEventListener("cancel", (evenement) => {
        evenement.preventDefault();
        fermer(true);
      });
      dialogue.append(formulaire);
      document.body.append(dialogue);
      ouverte = { dialogue, champs, id };
      try {
        dialogue.showModal();
      } catch {
        ouverte = null;
        dialogue.remove();
        return false;
      }
      champs[0].champ.focus();
      return true;
    },
    fermer() {
      if (ouverte !== null) fermer(true);
    },
  };
}
