import { preparerParametres } from "../../src/vm/parametres-applicatifs.mjs";

/** Saisie locale, facultative et réservée aux valeurs explicitement fournies par un tiers. */
export function creerSaisieParametres({ document, envoyer }) {
  let ouverte = null;

  function fermer(annule) {
    if (ouverte === null) return;
    const { dialogue, champs, id } = ouverte;
    ouverte = null;
    const valeurs = {};
    if (!annule) {
      for (const { nom, champ } of champs) if (champ.value !== "") valeurs[nom] = champ.value;
    }
    for (const { champ } of champs) champ.value = "";
    dialogue.close();
    dialogue.remove();
    envoyer(annule ? { id, annule: true } : { id, valeurs });
  }

  return {
    demander({ id, declarations }) {
      if (ouverte !== null || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id))
        return false;
      let demandes;
      try {
        if (!Array.isArray(declarations) || declarations.some(({ mode }) => mode !== "fourni"))
          return false;
        ({ demandes } = preparerParametres(declarations, {}, {}));
      } catch {
        return false;
      }
      if (demandes.length === 0) return false;
      const dialogue = document.createElement("dialog");
      dialogue.setAttribute("aria-labelledby", "titre-parametres-applicatifs");
      const formulaire = document.createElement("form");
      const titre = document.createElement("h2");
      titre.id = "titre-parametres-applicatifs";
      titre.textContent = "Configurer l’application";
      const explication = document.createElement("p");
      explication.textContent = "Ces informations sont facultatives et restent dans votre coffre.";
      formulaire.append(titre, explication);
      const champs = demandes.map(({ nom, libelle }, index) => {
        const etiquette = document.createElement("label");
        const champ = document.createElement("input");
        champ.id = `parametre-applicatif-${index}`;
        champ.type = "password";
        champ.autocomplete = "off";
        etiquette.htmlFor = champ.id;
        etiquette.textContent = libelle;
        formulaire.append(etiquette, champ);
        return { nom, champ };
      });
      const valider = document.createElement("button");
      valider.type = "submit";
      valider.textContent = "Continuer";
      const annuler = document.createElement("button");
      annuler.type = "button";
      annuler.textContent = "Annuler";
      annuler.addEventListener("click", () => fermer(true));
      formulaire.append(valider, annuler);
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
        champs[0].champ.focus();
      } catch {
        ouverte = null;
        dialogue.remove();
        return false;
      }
      return true;
    },
    fermer() {
      fermer(true);
    },
  };
}
