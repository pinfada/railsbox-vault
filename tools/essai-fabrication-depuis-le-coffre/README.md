# Essai #597 : de la désignation d'un projet à la décision du coffre

Ce dossier porte les preuves de
l'[ADR 0067](../../docs/decisions/0067-fabriquer-une-application-depuis-le-coffre.md). Rien ici
n'entre dans le produit. Les relevés datent du 1er janvier 2027.

| Fichier                | Rôle                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `designation.mjs`      | Lit ce que la personne tape, puis examine le dépôt sur les adresses publiques                     |
| `identite-atelier.mjs` | Maquette de la règle d'identité que le coffre devrait appliquer                                   |
| `jouer.mjs`            | Le passage chronométré, sans rien publier                                                         |
| `essai.test.mjs`       | Les épreuves, sans réseau : `node --test tools/essai-fabrication-depuis-le-coffre/essai.test.mjs` |
| `releve.json`          | Le relevé du passage                                                                              |

## Le passage joué

La piste éprouvée est A, l'atelier central, avec **notre fixture** `application-rails-new`. Elle n'a
pas de dépôt à elle : une branche temporaire `essai/597-fixture` en portait la copie à la racine. Le
workflow existant `distribuer-application.yml` a servi d'atelier, sans modification. Le rôle du
service qui détiendrait le jeton était tenu par la connexion GitHub déjà présente sur le poste.

| Moment                                                                                                                            | Depuis le début |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| La personne valide l'adresse du projet                                                                                            | 0 s             |
| Le dépôt est examiné, sans jeton                                                                                                  | 0,1 s           |
| La fabrication est lancée par l'API ([exécution 53071442399](https://github.com/pinfada/railsbox-vault/actions/runs/53071442399)) | 1,3 s           |
| Une machine se libère, après 4 min 21 s de file                                                                                   | 4 min 22 s      |
| La fabrication se termine, après 10 min 42 s de machine                                                                           | 15 min 4 s      |
| Le suivi sans jeton l'apprend                                                                                                     | 17 min 4 s      |
| La distribution est téléchargée, ses cinq morceaux relus contre leurs empreintes (203 Mo)                                         | 18 min 35 s     |
| Le coffre décide                                                                                                                  | 18 min 35 s     |

**Ce que le coffre décide**, avec son code actuel et les octets reçus :

- **telle quelle**, il refuse : `DISTRIBUTION_NON_SIGNEE`, raison `bundle-absent` ;
- **avec une signature simulée**, il accepte la version 1.0.0. La simulation ne remplace que le
  vérificateur Sigstore. L'empreinte signée, l'identité, l'étiquette et le plancher sont vérifiés ;
- **sans simulation**, le même code accepte notre distribution `v1.1.0`, déjà publiée et signée par
  notre workflow de publication. Ce cas ne passe pas par un atelier.

Ce passage est unique. Il ne dit rien de la dispersion. Trois exécutions de décembre, par l'essai de
distribution, ont pris de 11 min 15 s à 16 min 34 s de machine, d'où l'intervalle de 11 à 17
minutes.

**Le suivi public retarde.** GitHub laisse garder ces réponses une minute en cache. L'essai, qui
lisait une fois par minute, a vu l'étape en cours 2 min 30 s après son début, et la fin 2 minutes
après. L'écran d'attente ne doit pas promettre la seconde.

### Un premier lancement en échec

Message : « GitHub n'a pas rendu le numéro de l'exécution. » Cause : sans l'en-tête
`X-GitHub-Api-Version: 2026-03-10`, GitHub applique la version de 2022. Elle lance la fabrication
mais répond 204, sans corps. L'exécution 53071371598, partie ainsi, a été annulée. L'en-tête a été
ajouté et le passage rejoué en entier.

### Où l'essai s'arrête, et ce qui manque

L'essai s'arrête **à la signature**. Aller plus loin demande quatre choses qui n'existent pas :

1. un dépôt d'atelier, que seul le propriétaire peut décider de créer ;
2. un workflow de ce dépôt avec le droit `id-token: write`, pour obtenir un vrai certificat ;
3. une règle du coffre qui admette cet atelier : le code actuel n'en connaît que deux, celui de
   l'auteur et celui de notre référence ;
4. un jeton et une fonction chez Cloudflare, pour que le bouton du coffre lance la fabrication.

Le démarrage de l'application dans la machine virtuelle n'a pas été rejoué ici. Il est déjà éprouvé
en CI sur une application issue de la même fixture (`tests/e2e/application-exterieure.spec.mjs`).

## Prouvé

| Fait                                                                                                              | Comment                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Un visiteur sans jeton peut lire l'existence, le numéro, la licence, la révision et le verrou d'un dépôt public   | `designation.mjs`, passage joué                                                                                                           |
| L'API de GitHub répond aux pages d'autres sites, y compris pour le lancement d'un workflow                        | `Access-Control-Allow-Origin: *` sur la lecture et sur la requête préalable `OPTIONS`                                                     |
| Lancer une fabrication sans jeton est refusé                                                                      | 401, « Requires authentication »                                                                                                          |
| La page du coffre ne peut pas appeler l'API elle-même                                                             | Sa politique publiée dit `connect-src 'self'`                                                                                             |
| L'avancement d'une exécution publique se lit sans jeton ; son artefact, non                                       | 200 sur les étapes, 401 sur le téléchargement                                                                                             |
| L'adresse d'échange de la connexion GitHub n'autorise pas les pages d'autres sites                                | Aucun en-tête `Access-Control-Allow-Origin`, mesuré avec un identifiant fictif seulement                                                  |
| **GitHub sert, à l'adresse d'un dépôt, un commit qui ne vit que dans une fourche**                                | `git fetch https://github.com/cli/cli 7ff7c268…` rend un commit de `lnuxe/cli` (PR 15471 de ce projet, lecture seule)                     |
| `distribuer-application.yml` accepte n'importe quelle révision dans `git_ref`                                     | Lecture du workflow ; l'essai lui a passé une révision hors de la branche principale                                                      |
| **Avec le code actuel, deux applications signées par un même atelier sont interchangeables avant l'installation** | `essai.test.mjs`, épreuve « AUJOURD'HUI »                                                                                                 |
| La règle proposée refuse un autre dépôt, un dépôt recréé, une autre branche, un autre workflow                    | `essai.test.mjs`, sur la maquette                                                                                                         |
| Une livraison GitHub se télécharge par une redirection 302 vers `release-assets.githubusercontent.com`            | Requête sur une livraison publique de `cli/cli`                                                                                           |
| Une distribution pèse environ 205 Mo                                                                              | Descripteur de notre `v1.1.0` : 120,8 Mo de système, 48,3 d'instantané, 23,6 d'application, 12,3 du reste                                 |
| Un navigateur ne tient qu'un coffre                                                                               | Nom de volume unique dans `src/coquille/application-de-reference.mjs` ; l'isolation est mesurée par l'ADR 0018 (14 sondes sur 17 passent) |
| Le relais refuse un compte dont les pages ont un domaine personnalisé, dont celui de `home-hq`                    | 301 puis 502, suivi dans #600                                                                                                             |

## Lu

| Fait                                                                                                                              | Source                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lancer un workflow exige le droit « Actions : écriture » sur le dépôt                                                             | [API des workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event), [droits des jetons](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)                                             |
| Créer une fourche ou régler Pages demande « Administration : écriture »                                                           | [Droits des jetons](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)                                                                                                                                                      |
| L'échange de connexion exige le secret de l'application, même avec PKCE ; la connexion par code d'appareil s'en passe             | [Jetons d'utilisateur](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [applications OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)            |
| 60 lectures par heure et par adresse sans jeton, 5 000 avec celui d'une application installée                                     | [Quotas de l'API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)                                                                                                                                                                                    |
| Machines standard gratuites sur un dépôt public ; sinon 0,006 $ la minute, soit 0,10 $ au plus par fabrication                    | [Facturation](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [tarifs](https://docs.github.com/en/billing/reference/actions-runner-pricing)                                                                                                              |
| 20 travaux simultanés pour un compte gratuit                                                                                      | [Limites d'Actions](https://docs.github.com/en/actions/reference/limits)                                                                                                                                                                                                              |
| Un travail lancé par l'API peut écrire dans le cache partagé, sauf `cache-mode`                                                   | [Cache](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)                                                                                                                                                                                        |
| Le rang d'une exécution monte toujours et ne change pas si on la rejoue                                                           | [Contextes](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)                                                                                                                                                                                              |
| Usages interdits d'Actions                                                                                                        | [Conditions des produits](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions)                                                                                                                                              |
| Un dépôt public peut être vu et copié par fourche **dans GitHub** ; le reste dépend de sa licence                                 | [Conditions, D.5](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#5-license-grant-to-other-users), [licences](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) |
| Pages : site de 1 Go, 100 Go de trafic par mois                                                                                   | [Limites de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)                                                                                                                                                                            |
| Livraisons : moins de 2 Gio par fichier, ni taille totale ni débit limités. Un usage « significantly excessive » peut être freiné | [Livraisons](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [usage acceptable, § 9](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies#9-excessive-service-use)                                     |
| Un formulaire d'issue peut être pré-rempli par l'adresse                                                                          | [Créer une issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query)                                                                                                                                 |
| Fonctions Cloudflare : 100 000 appels par jour sans payer ; secrets chiffrés                                                      | [Tarifs des fonctions](https://developers.cloudflare.com/pages/functions/pricing/), [secrets](https://developers.cloudflare.com/pages/functions/bindings/#secrets)                                                                                                                    |
| R2 : 10 Go gratuits, puis 0,0185 $ par Go et par mois, sortie gratuite                                                            | [Tarifs R2](https://developers.cloudflare.com/r2/pricing/)                                                                                                                                                                                                                            |

## Non établi

- Une vraie signature par un atelier, et un coffre qui l'accepte sans simulation.
- L'avis de GitHub sur ses conditions, pour A comme pour B.
- L'accord de l'auteur de `home-hq`. Aucune copie de ce projet n'a été fabriquée ni publiée ici.
- Le relais lisant une livraison de 120 Mo, et le débit obtenu.
- La réponse de GitHub à une connexion avec un véritable identifiant d'application.
- La part des projets Rails publics qui se fabriquent sans blocage.

## Ce que vit la personne, écran par écran

**A. Atelier, bouton du coffre.**

1. « Quel projet voulez-vous ouvrir ? » Elle colle l'adresse.
2. « `joelgaff/home-hq` n'est pas encore prêt. Le préparer prend un quart d'heure à vingt minutes. »
   Elle appuie sur « Préparer ». Si le projet est prêt, cet écran n'apparaît pas.
3. « Préparation en cours, étape 2 sur 4. Vous pouvez fermer cette page. »
4. « L'application est prête », avec le nom du projet et « son auteur ne l'a ni préparée ni vérifiée
   ». Elle choisit sa phrase secrète.

**B. Atelier, formulaire GitHub.** Les écrans 1, 3 et 4 sont les mêmes. À l'écran 2, le bouton ouvre
GitHub dans un autre onglet. Elle se connecte, ou crée un compte, appuie sur le bouton de
validation, puis revient au coffre. Sa demande reste publique, sous son nom.

**C. Connexion à GitHub.**

1. Elle colle l'adresse, puis appuie sur « Se connecter à GitHub ».
2. GitHub lui demande d'installer notre application et d'accepter qu'elle écrive dans ses dépôts.
3. Une copie du projet apparaît dans son compte, avec un fichier de plus et des pages publiées.
4. Elle attend comme en A. L'écran final nomme **son** compte comme éditeur.

## La question à poser à GitHub

À envoyer par le propriétaire, au support de GitHub. Nous ne l'avons pas envoyée.

> Hello, I maintain a public open-source project, `pinfada/railsbox-vault`. It packages existing
> open-source Rails applications so that they run locally in a browser. I plan a dedicated public
> repository whose workflow packages a public, open-source licensed repository, signs the result
> with an artifact attestation, and publishes it as a release. A user would request a package from
> our web page, which would call `workflow_dispatch`. We would cap this at 20 runs a day, each up to
> 17 minutes long, and build each revision only once. Is this use allowed on standard GitHub-hosted
> runners under the Actions terms, in particular the clauses on serverless applications and on
> activity unrelated to the repository's own software project? If not, what would make it
> acceptable?
