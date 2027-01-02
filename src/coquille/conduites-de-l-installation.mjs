// Les CONDUITES d'une installation qui n'a pas abouti (#250) : ce qu'une personne lit quand le premier
// démarrage de son application n'a pas pu se terminer, ou quand le coffre porte un disque d'application
// que la coquille ne sait pas identifier.
//
// Un FRAGMENT de la table de `conduites-du-parcours.mjs`, comme `conduites-du-dephasage.mjs` : le
// cliquet (`coquille-parcours-conduites.test.mjs`) le lit à travers elle. Aucune de ces conduites ne
// propose d'effacer quoi que ce soit, et chacune ne nomme que des boutons que l'étape 4 offre alors
// (`accueil-de-la-mise-a-jour.mjs`, `gestesDAbri`).

import { CODES_REFUS_COQUILLE as C } from "./refus-de-coquille.mjs";

/**
 * Le fragment de table : pour chaque code, sa CLASSE et sa phrase. Les classes sont PASSÉES par la
 * table qui l'accueille, pour qu'aucun des deux modules n'importe l'autre.
 *
 * @param {Record<string, string>} K les classes de conduite
 */
export function conduitesDeLInstallation(K) {
  return {
    ...conduiteDeRepriseLocale(K),
    // L'installation RECONNUE : la signature tient (graine) ou le volume n'a jamais démarré (boot).
    [C.installationInachevee]: [
      K.recommencer,
      "L'installation de votre application n'a pas pu se terminer. Rien n'est perdu : votre coffre " +
        "ne contient encore aucune donnée de l'application. Cliquez sur « Reprendre l'installation ». " +
        "Si cela recommence, cette adresse ne sert pas correctement l'application : vous pouvez " +
        "alors verrouiller votre coffre, et réessayer plus tard.",
    ],
    // Le volume a SERVI : l'adresse n'a pas fourni l'application, et il n'y a rien à reprendre (#255).
    [C.artefactDuDemarrageRefuse]: [
      K.attendre,
      "Cette adresse n'a pas pu fournir l'application (téléchargement refusé, interrompu ou " +
        "altéré). Vos données sont intactes dans votre coffre : rien n'a été démarré ni modifié. " +
        "Réessayez plus tard ; si cela recommence, c'est cette adresse qui ne sert pas " +
        "correctement l'application.",
    ],
    // L'application a été installée, la machine a démarré, et l'APPLICATION n'a pas répondu (#351).
    // La cause, en clair, est ajoutée par la page après cette phrase (`conduiteDuDemarrageEchoue`).
    [C.applicationEnEchec]: [
      K.recommencer,
      "L'application n'a pas démarré. Vos données sont intactes dans votre coffre. Vous pouvez " +
        "cliquer de nouveau sur « Démarrer l'application » ; si cela recommence, la cause ci-dessous " +
        "vient de l'application, et c'est à son éditeur de la corriger.",
    ],
    // L'adresse applicative n'a pas été relue vide (#603, ADR 0069). Trois gestes, du plus simple au plus
    // coûteux : Firefox figé ne s'en relève qu'en relançant le navigateur (mesuré).
    [C.stockageApplicatifNonVide]: [
      K.recommencer,
      "Votre coffre n'a pas été créé : ce qu'une application a laissé dans ce navigateur n'a pas pu " +
        "être effacé. Fermez les autres onglets de RailsBox Vault, rechargez cette page, puis " +
        "recommencez. Si cela se répète, fermez complètement votre navigateur et rouvrez-le.",
    ],
    // Le site n'a pas servi la réponse qui efface : rien, du côté de la personne, n'y changerait quoi que ce soit.
    [C.effacementNonServi]: [
      K.recommencer,
      "Votre coffre n'a pas été créé : le site de RailsBox Vault n'a pas envoyé la réponse " +
        "attendue. Réessayez plus tard.",
    ],
    // L'état AMBIGU : un disque anonyme que rien ne prouve être une installation interrompue.
    [C.volumeApplicatifSansManifeste]: [
      K.autre,
      "Votre coffre contient déjà un disque d'application dont l'état ne peut pas être vérifié ici. " +
        "Rien n'a été effacé ni modifié. N'effacez rien : verrouillez votre coffre, puis demandez " +
        "de l'aide.",
    ],
  };
}

function conduiteDeRepriseLocale(K) {
  return {
    [C.instantaneLocalEcarte]: [
      K.recommencer,
      "Vos données dans le coffre n'ont pas été modifiées. Rechargez la page, puis rouvrez votre " +
        "coffre. Votre application redémarrera depuis le début : ce sera plus long cette fois.",
    ],
  };
}
