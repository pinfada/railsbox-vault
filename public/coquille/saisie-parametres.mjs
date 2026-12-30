import { DELAI_SAISIE_PARAMETRES_MS } from "/src/vm/canal-parametres.mjs";
import { preparerParametres } from "/src/vm/parametres-applicatifs.mjs";

/** Saisie locale, facultative et réservée aux valeurs explicitement fournies par un tiers. */
export function creerSaisieParametres({ document, envoyer, delaiMs = DELAI_SAISIE_PARAMETRES_MS }) {
  let ouverte = null;

  function fermer(annule, notifier = true) {
    if (ouverte === null) return;
    const { dialogue, champs, id, minuterie, echeance } = ouverte;
    clearTimeout(minuterie);
    annule ||= performance.now() >= echeance;
    ouverte = null;
    const valeurs = {};
    if (!annule) {
      for (const { nom, champ } of champs) if (champ.value !== "") valeurs[nom] = champ.value;
    }
    for (const { champ } of champs) champ.value = "";
    dialogue.close();
    dialogue.remove();
    if (notifier) envoyer(annule ? { id, annule: true } : { id, valeurs });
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
      const erreur = document.createElement("p");
      erreur.setAttribute("role", "alert");
      formulaire.append(titre, explication);
      const champs = demandes.map(({ nom, libelle }, index) => {
        const etiquette = document.createElement("label");
        const champ = document.createElement("textarea");
        champ.id = `parametre-applicatif-${index}`;
        champ.rows = 2;
        champ.maxLength = 4096;
        champ.spellcheck = false;
        champ.className = "valeur-parametre-applicatif";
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
      formulaire.append(erreur, valider, annuler);
      formulaire.addEventListener("submit", (evenement) => {
        evenement.preventDefault();
        const encodeur = new TextEncoder();
        const tropLong = champs.find(({ champ }) => encodeur.encode(champ.value).length > 4096);
        if (tropLong) {
          erreur.textContent = "Cette valeur dépasse la limite de 4 096 octets.";
          tropLong.champ.focus();
          return;
        }
        fermer(false);
      });
      dialogue.addEventListener("cancel", (evenement) => {
        evenement.preventDefault();
        fermer(true);
      });
      dialogue.append(formulaire);
      document.body.append(dialogue);
      ouverte = {
        dialogue,
        champs,
        id,
        echeance: performance.now() + delaiMs,
        minuterie: setTimeout(() => fermer(true), delaiMs),
      };
      try {
        dialogue.showModal();
        champs[0].champ.focus();
      } catch {
        clearTimeout(ouverte.minuterie);
        ouverte = null;
        dialogue.remove();
        return false;
      }
      return true;
    },
    fermer(id = null) {
      if (id === null || id === ouverte?.id) fermer(true, false);
    },
  };
}
