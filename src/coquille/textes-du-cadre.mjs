// Ce que la page dit de l'adresse applicative (#640) : tant qu'elle n'a pas répondu, puis quand elle ne
// répond pas, AVANT de démarrer et à la place d'un cadre masqué.

export const MESSAGES_DU_CADRE = Object.freeze({
  attenduAvantLeCadre:
    "La page prépare l'affichage de l'application. Le bouton pour la démarrer apparaît dès que " +
    "c'est prêt.",
  applicationAvantLeCadre:
    "L'application n'est pas encore démarrée : la page prépare son affichage.",
  cadreInjoignable:
    "L'application ne peut pas s'afficher pour le moment : l'adresse dont elle a besoin ne répond " +
    "pas. Vos données restent dans votre coffre, sur cet appareil. Vérifiez votre connexion. " +
    "Quand elle est revenue, cliquez sur « Recharger la page », puis rouvrez votre coffre.",
  attenduSansLeCadre:
    "Vérifiez votre connexion, puis cliquez sur « Recharger la page ». Il est inutile de démarrer " +
    "l'application avant.",
  applicationSansLeCadre:
    "L'application ne s'affiche pas : son adresse ne répond pas. Le message affiché sur cette page " +
    "dit quoi faire.",
});
