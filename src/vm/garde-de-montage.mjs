/** Verrou à sens unique : une écriture prématurée interdit aussi toute autorisation ultérieure. */
export function creerGardeDeMontage() {
  let etat = "verrouille";
  return {
    verifier() {
      if (etat === "autorise") return true;
      etat = "refuse";
      return false;
    },
    autoriser() {
      if (etat !== "verrouille") throw new Error("Autorisation du disque refusée.");
      etat = "autorise";
    },
  };
}
