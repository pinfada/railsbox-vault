import { stripVTControlCharacters } from "node:util";
// Conserve les avertissements même quand le journal Docker dépasse sa limite d'affichage.
export function creerSuiviDeFabrication() {
  const suivi = { etat: "en cours", journal: "", avertissements: [], erreur: null };
  let ligneInachevee = "";
  let finDesErreurs = "";

  function lireLigne(ligne) {
    if (ligne.startsWith("Attention : ") && suivi.avertissements.length < 50) {
      suivi.avertissements.push(ligne.slice(0, 8000));
    }
  }

  return {
    suivi,
    ajouter(texte, sortieStandard = false) {
      texte = stripVTControlCharacters(texte);
      suivi.journal = (suivi.journal + texte).slice(-100000);
      if (!sortieStandard) {
        finDesErreurs = (finDesErreurs + texte).slice(-20000);
        return;
      }
      const lignes = (ligneInachevee + texte).split(/\r?\n/);
      ligneInachevee = lignes.pop().slice(0, 10000);
      for (const ligne of lignes) lireLigne(ligne);
    },
    terminer() {
      if (ligneInachevee) lireLigne(ligneInachevee);
      ligneInachevee = "";
      const motif = /(?:^|\r?\n)Impossible de fabriquer le paquet : ([\s\S]*)$/;
      const explication = finDesErreurs.match(motif)?.[1]?.trim();
      if (explication) suivi.erreur = explication.slice(0, 8000);
      finDesErreurs = "";
    },
  };
}
