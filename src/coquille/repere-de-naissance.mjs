// À QUI est le `sessionStorage` de cet onglet ? (#603, ADR 0069)
//
// Le vidage qui précède la naissance d'un coffre n'atteint que l'onglet qui la demande : un `sessionStorage`
// appartient à un onglet. Un onglet laissé ouvert garde donc ce que l'application d'un coffre disparu y a
// déposé. Chaque naissance tire un REPÈRE, rangé à côté du volume ; chaque onglet retient, dans le
// `sessionStorage` de la COQUILLE, celui du coffre pour lequel le sien a été effacé. S'ils diffèrent, la
// frontière fait effacer avant de servir.
//
// Le repère n'est pas un secret, n'ouvre rien, et n'entre ni dans le volume ni dans une sauvegarde. Il vit
// dans l'OPFS, comme `parcours.json` : la coquille n'écrit pas dans `localStorage` (ADR 0040).

export const FICHIER_DU_REPERE = "naissance-du-coffre";
const CLE_DE_L_ONGLET = "vault.coffre-de-cet-onglet";

/**
 * @param {{ ouvrirLaRacine: () => Promise<FileSystemDirectoryHandle>, session: () => Storage,
 *           tirer: () => string }} monde
 */
export function creerLeRepereDeNaissance({ ouvrirLaRacine, session, tirer }) {
  /** Le repère du coffre, une fois lu ou écrit par cette page ; `null` tant qu'il n'est pas établi. */
  let repere = null;

  async function lire() {
    try {
      const fichier = await (await ouvrirLaRacine()).getFileHandle(FICHIER_DU_REPERE);
      return (await (await fichier.getFile()).text()) || null;
    } catch (erreur) {
      if (erreur?.name === "NotFoundError") return null;
      throw erreur;
    }
  }

  async function ecrire() {
    const valeur = tirer();
    const fichier = await (
      await ouvrirLaRacine()
    ).getFileHandle(FICHIER_DU_REPERE, { create: true });
    const flux = await fichier.createWritable();
    await flux.write(valeur);
    await flux.close();
    return valeur;
  }

  /** Cet onglet a été effacé pour ce coffre. Non retenu, il le sera de nouveau : jamais l'inverse. */
  function retenir() {
    if (repere === null) return;
    try {
      session().setItem(CLE_DE_L_ONGLET, repere);
    } catch {
      // Le prochain chargement effacera encore.
    }
  }

  return Object.freeze({
    retenir,
    /**
     * Un coffre va naître, et cet onglet vient d'être vidé. Faux si le repère n'a pas pu être écrit : le
     * coffre ne doit pas naître, un autre onglet le prendrait pour le précédent.
     */
    async naitre() {
      try {
        repere = await ecrire();
      } catch {
        return false;
      }
      retenir();
      return true;
    },
    /** Un coffre d'avant ce repère en reçoit un ici. Un repère ou un onglet illisible : effacer. */
    async sessionAVider() {
      try {
        repere ??= (await lire()) ?? (await ecrire());
        return session().getItem(CLE_DE_L_ONGLET) !== repere;
      } catch {
        return true;
      }
    },
  });
}
