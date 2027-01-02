// Ce que cette version ne promet pas, dit à la personne sur l'écran d'entrée (#195, publication,
// étape 4 du 26/11/2026).
//
// Ces textes DÉCLARENT : ils ne corrigent rien. Chaque chiffre vient de `docs/quality-attributes.md`, et
// la page de détail (`docs/limites-de-cette-version.md`) donne sa valeur exacte, son environnement et sa
// date ; l'épreuve `coquille-limites-de-l-entree.test.mjs` exige que tout chiffre dit ici s'y retrouve.
// Un chiffre qui change se change ici ET dans la page de détail, puis `node tools/relecture-parcours.mjs`
// régénère la page de relecture. Le palier d'usage n'est pas redéfini ici : `docs/vision.md` et
// `SECURITY.md` (§ « Gates d'utilisation ») font foi.

const LIEN_DU_DETAIL =
  "https://github.com/pinfada/railsbox-vault/blob/main/docs/limites-de-cette-version.md";

export const LIMITES = Object.freeze({
  titre: "Ce que cette version ne promet pas",
  limites: Object.freeze([
    Object.freeze({
      cle: "chromium",
      titre: "Chrome ou Edge seulement",
      texte:
        "Utilisez Chrome ou Edge récents, sur ordinateur. Dans Firefox, l'application ne démarre " +
        "pas. Safari n'est pas pris en charge.",
    }),
    Object.freeze({
      cle: "premier-demarrage",
      titre: "Un premier démarrage d'environ une minute",
      texte:
        "Le premier démarrage dure de 47 à 51 secondes à 50 Mbit/s, et environ 180 secondes à 10 " +
        "Mbit/s, sur nos tests. Sur un portable modeste ou un téléphone, ce n'est pas mesuré.",
    }),
    Object.freeze({
      cle: "telechargement",
      titre: "Un gros téléchargement",
      texte:
        "Le premier démarrage télécharge environ 200 Mo. Évitez une connexion limitée en volume.",
    }),
    Object.freeze({
      cle: "memoire",
      titre: "Beaucoup de mémoire",
      texte:
        "L'application réserve 512 Mo pour elle seule. Le navigateur a dépassé 1,5 Go au plus fort " +
        "du démarrage, au-delà de la cible de 1,2 Go. Fermez vos autres onglets.",
    }),
    Object.freeze({
      cle: "donnees",
      titre: "Données non sensibles seulement",
      texte:
        "N'y mettez aucune donnée réelle ni sensible. Cette version sert à essayer, pas à garder " +
        "des secrets.",
    }),
    Object.freeze({
      cle: "paquet",
      titre: "Une application non signée",
      texte:
        "Sans lien de distribution signée, rien ne prouve que le code reçu vient bien de son " +
        "auteur. Ouvrez l'application depuis son lien signé lorsqu'il existe.",
    }),
    Object.freeze({
      cle: "hors-connexion",
      titre: "Une connexion pour ouvrir l'application",
      texte:
        "Il faut Internet au premier démarrage, puis à chaque réouverture de l'application. Sans " +
        "connexion, votre coffre s'ouvre, mais l'application ne s'affiche pas.",
    }),
  ]),
  detail: Object.freeze({
    libelle: "Les chiffres et leurs sources",
    lien: LIEN_DU_DETAIL,
  }),
});

/**
 * Les écrans qui montrent les limites : la CRÉATION, et elle seule. Les limites se disent avant que la
 * personne crée quoi que ce soit ; à la réouverture elle les a déjà lues, et le champ de la phrase doit
 * rester à l'écran (ADR 0043, R1-bis). Elles sont écrites dans la promesse de l'entrée : cet écran est
 * donc aussi un écran de `ECRANS_DE_L_ENTREE` (épreuve `coquille-limites-de-l-entree.test.mjs`).
 */
export const ECRANS_DES_LIMITES = Object.freeze(["creer"]);

/** Vrai si l'écran montre les limites. La page applique ce verdict, elle ne le décide pas. */
export function limitesAffichees(ecranId) {
  return ECRANS_DES_LIMITES.includes(ecranId);
}

/**
 * Les limites adaptées à ce qui est réellement ouvert à la création : si une distribution signée
 * a été vérifiée (`distributionCreation.ok === true`), la limite `paquet` le dit explicitement tout
 * en précisant que la coquille elle-même n'est pas encore signée.
 *
 * @param {object | null | undefined} distributionCreation
 */
export function limitesPourLaCreation(distributionCreation) {
  if (distributionCreation?.ok !== true) return LIMITES.limites;
  const { depot, tag } = distributionCreation;
  return Object.freeze(
    LIMITES.limites.map((limite) =>
      limite.cle !== "paquet"
        ? limite
        : Object.freeze({
            cle: "paquet",
            titre: "Application signée, coquille non signée",
            texte:
              `L'application (${tag}) est signée par github.com/${depot} et sa signature a été ` +
              "vérifiée. La page qui l'ouvre (la coquille) n'est pas encore signée.",
          }),
    ),
  );
}
