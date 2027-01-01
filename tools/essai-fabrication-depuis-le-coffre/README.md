# Essai #597 : ouvrir un projet GitHub depuis le coffre

Ce dossier porte les preuves et le détail de
l'[ADR 0067](../../docs/decisions/0067-fabriquer-une-application-depuis-le-coffre.md). Rien ici
n'entre dans le produit. Les relevés datent du 1er janvier 2027.

**L'ADR est accepté, réduit pour le MVP** : un seul projet, que le propriétaire publie depuis son
propre dépôt. Le passage 1 a exactement cette forme. Les dépôts de préparation, l'étape qui signe et
les voies 2 et 3 décrivent la suite.

| Fichier                      | Rôle                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `verifier-prepare.mjs`       | Passage 1 : un dépôt à part, sa vraie signature, le relais publié et le code du produit           |
| `releve-projet-prepare.json` | Le relevé du passage 1                                                                            |
| `designation.mjs`            | Lit ce que la personne tape, puis examine le dépôt sur les adresses publiques                     |
| `projet-prepare.mjs`         | Maquette des règles neuves : la liste, le nom signé, l'étape qui signe                            |
| `jouer.mjs`, `releve.json`   | Passage 2 : la fabrication chronométrée, sans rien publier, et son relevé                         |
| `essai.test.mjs`             | Les épreuves, sans réseau : `node --test tools/essai-fabrication-depuis-le-coffre/essai.test.mjs` |

## Passage 1 : un projet préparé d'avance, avec une vraie signature

Le dépôt `pinfada/railsbox-vault-essai-distribution` existe depuis décembre. Il publie une
application de démonstration avec `ouvrir-dans-un-coffre.yml`, sous l'étiquette `v0.1.1`
([exécution 49181539306](https://github.com/pinfada/railsbox-vault-essai-distribution/actions/runs/49181539306),
11 min 24 s de fabrication et 41 s de signature et de publication). Il a la forme d'un dépôt de
préparation, à une différence près : son application vient du même dépôt. Le script le lit sans rien
écrire :

- **le coffre accepte**, en 0,3 s, par le relais de la coquille publiée. Rien n'est simulé :
  vérificateur Sigstore vendu, racine embarquée, identité, étiquette ;
- les neuf fichiers de l'image, 323 646 091 octets, arrivent par le relais et sont conformes au
  descripteur signé. Ils ont pris 6 à 9 secondes depuis un centre de données, ce qui ne dit rien
  d'une connexion domestique ;
- le même paquet, présenté à un coffre qui attend un autre numéro de dépôt, est refusé :
  `VAULT_COQUILLE_EDITEUR_INATTENDU` ;
- le descripteur signé **ne nomme pas** le projet d'origine. C'est ce que le lot 1 doit ajouter,
  après le MVP : quand l'auteur publie lui-même, la signature suffit. Le contrôle de forme du
  produit admet déjà ce champ de plus.

## Passage 2 : désigner, fabriquer, décider, chronométré

Ce passage mesure la fabrication, commune aux trois voies. Il a servi **notre fixture**
`application-rails-new`, désignée par l'adresse d'un dépôt et une révision. Elle n'a pas de dépôt à
elle : une branche temporaire `essai/597-fixture` en portait la copie à la racine. Le workflow
existant `distribuer-application.yml` a servi d'atelier, sans modification. Le rôle du service qui
détiendrait le jeton était tenu par la connexion GitHub déjà présente sur le poste.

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
  vérificateur Sigstore. L'empreinte signée, l'identité, l'étiquette et le plancher sont vérifiés.

Ce passage est unique. Il ne dit rien de la dispersion. Trois exécutions de décembre, par l'essai de
distribution, ont pris de 11 min 15 s à 16 min 34 s de machine, d'où l'intervalle de 11 à 17
minutes.

**Le suivi public retarde.** GitHub laisse garder ces réponses une minute en cache. L'essai, qui
lisait une fois par minute, a vu l'étape en cours 2 min 30 s après son début, et la fin 2 minutes
après. Un écran d'attente ne devrait pas promettre la seconde.

### Un premier lancement en échec

Message : « GitHub n'a pas rendu le numéro de l'exécution. » Cause : sans l'en-tête
`X-GitHub-Api-Version: 2026-03-10`, GitHub applique la version de 2022. Elle lance la fabrication
mais répond 204, sans corps. L'exécution 53071371598, partie ainsi, a été annulée. L'en-tête a été
ajouté et le passage rejoué en entier.

### Où l'essai s'arrête, et ce qui manque

Les deux passages n'ont pas été réunis : aucun dépôt ne fabrique encore le projet **d'un autre
dépôt** avec une vraie signature. Il faudrait :

1. un dépôt de préparation, que seul le propriétaire peut décider de créer, avec ses pages, ses
   étiquettes `v*` protégées, et le droit donné à ces étiquettes de publier dans l'environnement
   `github-pages` (le dépôt d'essai porte ce réglage) ;
2. l'étape qui signe, qui n'existe qu'en maquette dans `projet-prepare.mjs` ;
3. la liste et la comparaison du nom dans le coffre.

Le démarrage dans la machine virtuelle n'a pas été rejoué ici. Il est déjà éprouvé en CI sur une
application issue de la même fixture (`tests/e2e/application-exterieure.spec.mjs`).

## Prouvé

| Fait                                                                                                                                           | Comment                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Le coffre actuel accepte une application signée par un dépôt à part, sans changement de code                                                   | Passage 1                                                                                                             |
| Le relais publié transmet un fichier de 173 Mo depuis les pages GitHub                                                                         | Passage 1                                                                                                             |
| **Avec un dépôt commun, deux applications sont interchangeables avant l'installation ; avec un dépôt par projet, le produit refuse l'échange** | `essai.test.mjs`, les deux épreuves « AUJOURD'HUI »                                                                   |
| La coquille range un plancher signé **avant** de refuser la version                                                                            | Lecture de `src/coquille/distribution-du-demarrage.mjs`, lignes 225 à 233                                             |
| La page du coffre ne peut pas appeler l'API de GitHub                                                                                          | Sa politique publiée dit `connect-src 'self'`                                                                         |
| Toutes les applications s'affichent depuis une seule adresse                                                                                   | La même politique dit `frame-src 'self' https://railsbox-vault-app.pages.dev` (#603)                                  |
| Un navigateur ne tient qu'un coffre                                                                                                            | Nom de volume unique dans `src/coquille/application-de-reference.mjs`                                                 |
| **GitHub sert, à l'adresse d'un dépôt, un commit qui ne vit que dans une fourche**                                                             | `git fetch https://github.com/cli/cli 7ff7c268…` rend un commit de `lnuxe/cli` (PR 15471 de ce projet, lecture seule) |
| Lancer une fabrication sans jeton est refusé ; son avancement se lit sans jeton, son artefact non                                              | 401, 200 et 401                                                                                                       |
| L'adresse d'échange de la connexion GitHub n'autorise pas les pages d'autres sites                                                             | Aucun en-tête `Access-Control-Allow-Origin`, mesuré avec un identifiant fictif seulement                              |
| Une livraison GitHub se télécharge par une redirection 302 vers `release-assets.githubusercontent.com`                                         | Requête sur une livraison publique de `cli/cli`                                                                       |
| Une distribution pèse 203 Mo sans le noyau ni l'amorce (passage 2), et 324 Mo en tout (passage 1)                                              | Les deux relevés                                                                                                      |
| Le relais rend 502 pour un compte dont les pages ont un domaine personnalisé, dont celui de `home-hq`, et 404 pour un dépôt sans distribution  | Requêtes sur le relais publié, #600                                                                                   |

## Lu

| Fait                                                                                                                                            | Source                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lancer un workflow exige le droit « Actions : écriture » sur le dépôt                                                                           | [API des workflows](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event), [droits des jetons](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)                                             |
| « Actions : écriture » permet aussi de relancer, d'effacer une exécution, de désactiver un workflow et de changer le format du jeton d'identité | [Droits des applications](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)                                                                                                                                                                        |
| Un droit plus étroit que « Administration » suffit pour créer un dépôt ; l'application reçoit l'accès aux dépôts qu'elle crée                   | [Choisir les droits](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)                                                                                                                                             |
| Écrire un fichier de workflow demande « Workflows : écriture » en plus de « Contenu : écriture »                                                | [Droits des applications](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)                                                                                                                                                                        |
| Le jeton d'une personne expire après huit heures                                                                                                | [Renouveler un jeton](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)                                                                                                                                            |
| Activer les pages d'un dépôt demande « Pages : écriture » et « Administration : écriture »                                                      | [API des pages](https://docs.github.com/en/rest/pages/pages#create-a-github-pages-site)                                                                                                                                                                                               |
| L'échange de connexion exige le secret de l'application, même avec PKCE ; la connexion par code d'appareil s'en passe                           | [Jetons d'utilisateur](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app), [applications OAuth](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)            |
| 60 lectures par heure et par adresse sans jeton, 5 000 avec celui d'une application installée                                                   | [Quotas de l'API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)                                                                                                                                                                                    |
| Machines standard gratuites sur un dépôt public ; sinon 0,006 $ la minute, soit 0,10 $ au plus par fabrication                                  | [Facturation](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [tarifs](https://docs.github.com/en/billing/reference/actions-runner-pricing)                                                                                                              |
| 20 travaux simultanés pour un compte gratuit                                                                                                    | [Limites d'Actions](https://docs.github.com/en/actions/reference/limits)                                                                                                                                                                                                              |
| Un travail lancé par l'API peut écrire dans le cache partagé, sauf `cache-mode`                                                                 | [Cache](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)                                                                                                                                                                                        |
| Le rang d'une exécution monte toujours et ne change pas si on la rejoue                                                                         | [Contextes](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)                                                                                                                                                                                              |
| Usages interdits d'Actions                                                                                                                      | [Conditions des produits](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions)                                                                                                                                              |
| Un dépôt public peut être vu et copié par fourche **dans GitHub** ; le reste dépend de sa licence                                               | [Conditions, D.5](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#5-license-grant-to-other-users), [licences](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) |
| Pages : site de 1 Go, 100 Go de trafic par mois                                                                                                 | [Limites de Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)                                                                                                                                                                            |
| Livraisons : moins de 2 Gio par fichier, ni taille totale ni débit limités. Un usage « significantly excessive » peut être freiné               | [Livraisons](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases), [usage acceptable, § 9](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies#9-excessive-service-use)                                     |
| Un formulaire d'issue peut être pré-rempli par l'adresse                                                                                        | [Créer une issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query)                                                                                                                                 |
| Fonctions Cloudflare : 100 000 appels par jour sans payer ; secrets chiffrés                                                                    | [Tarifs des fonctions](https://developers.cloudflare.com/pages/functions/pricing/), [secrets](https://developers.cloudflare.com/pages/functions/bindings/#secrets)                                                                                                                    |
| R2 : 10 Go gratuits, puis 0,0185 $ par Go et par mois, sortie gratuite                                                                          | [Tarifs R2](https://developers.cloudflare.com/r2/pricing/)                                                                                                                                                                                                                            |

## Non établi

- Un vrai dépôt de préparation qui fabrique et signe le projet d'un autre dépôt.
- L'étape qui signe, hors maquette.
- L'avis de GitHub sur ses conditions, pour les trois voies.
- L'accord de l'auteur de `home-hq`. Aucune copie de ce projet n'a été fabriquée ni publiée ici.
- La réponse de GitHub à une connexion avec un véritable identifiant d'application.
- La part des projets Rails publics qui se fabriquent sans blocage.

## Les trois voies, comparées

|                          | 1. Préparé d'avance                                                                                                      | 2. Bouton « Préparer »                                                                                                                       | 3. Compte de la personne                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Écrans                   | Elle colle l'adresse. L'écran nomme le projet et dit que son auteur ne l'a ni préparé ni vérifié. Elle choisit sa phrase | Les mêmes, avec deux de plus : « Le préparer prend un quart d'heure à vingt minutes », puis « Étape 2 sur 4, vous pouvez fermer cette page » | Détaillés plus bas                                                          |
| Projets acceptés         | La liste                                                                                                                 | La liste, tant que GitHub n'a pas répondu et que l'isolation n'est pas réglée                                                                | Tout projet public sous licence libre, une fois l'isolation réglée          |
| Compte GitHub            | Non                                                                                                                      | Non                                                                                                                                          | Oui                                                                         |
| À héberger               | Un dépôt public par projet                                                                                               | Un atelier, et une fonction chez Cloudflare                                                                                                  | Une application GitHub et une fonction chez Cloudflare                      |
| Minutes de CI            | 11 à 17 par version, gratuites, quand le propriétaire le décide                                                          | Les mêmes, quand un visiteur le demande, prises sur les 20 travaux simultanés partagés avec notre CI                                         | Les mêmes, sur le compte de la personne                                     |
| Abus, et sa borne        | Personne d'autre ne peut lancer                                                                                          | Tout visiteur peut demander. Un plafond par jour, qu'un seul abus suffit à épuiser                                                           | Chacun n'use que son compte                                                 |
| Secret, et où il vit     | Aucun                                                                                                                    | Un jeton « Actions : écriture » de notre compte, dans la fonction, à renouveler                                                              | Le secret de notre application et le jeton de la personne, dans la fonction |
| Signature dans le coffre | La règle actuelle                                                                                                        | La règle actuelle avec un dépôt par projet, une règle nouvelle avec un atelier commun                                                        | La règle actuelle                                                           |

Une quatrième voie a été écartée : un formulaire GitHub pré-rempli qui lance notre atelier. La
personne y perd un geste et un compte, et l'atelier reste sous le nôtre. Notre propre machine de
fabrication est écartée aussi : la signature sans clé exige une machine de GitHub.

## La voie 3, fabriquer dans le compte de la personne

C'est la cible proposée après le MVP. La version précédente de l'ADR la jugeait mal sur deux points
: le jeton ne passe pas par la page, et un droit manquait.

**Ce que vit la personne.**

1. Elle colle l'adresse d'un projet public, puis appuie sur « Se connecter à GitHub ». Il lui faut
   un compte.
2. GitHub lui montre notre application et les droits qu'elle demande. Elle accepte.
3. Notre fonction crée dans son compte un petit dépôt public, par exemple `personne/coffre-home-hq`,
   et y écrit le même contenu que pour la voie 1.
4. Elle attend 15 à 20 minutes. Elle peut fermer la page.
5. L'application s'ouvre. L'écran nomme le projet d'origine, et dit qu'elle a été préparée depuis
   **son** compte.

**Les droits demandés**, tous en écriture :

| Droit              | Pourquoi                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Administration** | Créer le dépôt, activer ses pages, protéger ses étiquettes et les autoriser à publier. C'est le droit le plus large, et celui que la personne hésitera à donner |
| Contenu            | Écrire le fichier qui nomme le projet, puis poser l'étiquette                                                                                                   |
| **Workflows**      | Écrire ou mettre à jour le fichier de fabrication                                                                                                               |
| Pages              | Activer les pages du dépôt neuf ; la publication elle-même se fait avec le jeton du workflow                                                                    |

Un droit plus étroit existe pour créer un dépôt, mais activer les pages exige quand même «
Administration ». GitHub donne à l'application l'accès aux dépôts qu'elle crée : elle n'a donc pas
besoin de voir les autres projets de la personne. Nous n'avons pas établi si l'installation oblige
quand même à en choisir un.

**Où vit le jeton.** L'échange exige le secret de notre application et ne peut pas se faire depuis
une page. Une fonction chez Cloudflare le fait, garde le jeton le temps de créer le dépôt, puis
l'oublie. La page ne le voit jamais. Un jeton non oublié expire après huit heures.

**Ce qu'elle coûte.** Une application GitHub à enregistrer et à maintenir, une fonction, un secret,
et un parcours de connexion. Aucune minute de CI sur notre compte.

**Ce qu'elle règle.** Un code hostile s'exécute au nom de la personne, et non du propriétaire. Un
compte piraté ne touche que ses propres coffres. La contrepartie doit être dite : c'est alors
**son** compte qui risque une suspension.

**Ce qu'elle ne règle pas.**

- **L'isolation.** Tout projet public serait admis, donc l'adresse unique ne tient plus. L'ADR 0018
  refuse un joker de sous-domaine, et demande de republier la coquille à chaque ajout. Cela ne
  convient pas à une liste ouverte : il faut un nouvel ADR.
- **Les conditions de GitHub.** Chaque dépôt publie son propre projet, ce qui paraît conforme. Le
  lancement part encore d'une page web. La question ci-dessous reste à poser.

**Ce que le MVP prépare déjà** : le modèle de dépôt, l'étape qui signe, la comparaison du nom et
l'écran de choix resserviront tels quels.

## Le bouton « Préparer », si on y revenait

La fonction posséderait un jeton « Actions : écriture ». D'après la documentation, ce droit permet
aussi de relancer ou d'effacer une exécution, de désactiver un workflow, et de changer le format du
jeton d'identité du dépôt. Un jeton volé saurait donc :

- effacer les exécutions qui servent de compteur aux plafonds ;
- remplir les vingt travaux simultanés du compte, et bloquer notre CI ;
- relancer une ancienne fabrication. Le rang d'une exécution ne change pas quand on la rejoue : ce
  rang ne peut pas servir de version.

L'atelier publierait son état (« en cours », « échec », code) dans un fichier de ses pages, lu par
le relais. Le coffre n'appellerait pas l'API de GitHub : sans jeton, elle n'accorde que 60 lectures
par heure et par adresse, et une fonction partagerait ses adresses avec d'autres. Le relais admet
déjà un tel nom de fichier.

Les échecs à expliquer dans les mots de la personne : projet introuvable ou privé, trop gros, sans
application Rails, licence non admise, secret trouvé, version de Ruby non prise en charge, base
secondaire de données (ADR 0057), construction en échec, atelier complet pour aujourd'hui. Dans la
voie 1, c'est le propriétaire qui les lit, dans la CI.

## Pourquoi pas un atelier commun

Un seul dépôt pour tous les projets obligerait à rouvrir l'ADR 0059 sur chacun de ces points :

| Point                         | Aujourd'hui                                 | Avec un atelier commun                                                                     |
| ----------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Épinglage scellé (`VLTEPN01`) | Cinq champs, dont le dépôt qui signe        | Un champ de plus, le projet d'origine, donc un nouveau format persistant                   |
| Référence et version (§ 2)    | Étiquette `vX.Y.Z` égale à la version       | Une étiquette ne peut plus servir à plusieurs applications                                 |
| Plancher (§ 4)                | Posé par l'étiquette suivante du même dépôt | Une voie de publication d'urgence par application                                          |
| Redirection (§ 8)             | Toujours refusée                            | À suivre : les pages sont limitées à 1 Go, et les livraisons répondent par une redirection |
| Éditeur affiché               | Le dépôt qui signe                          | Un dépôt qui ne dit rien de l'application                                                  |

Un dépôt par projet évite tout cela. Ses limites : 1 Go par site, soit trois à quatre versions, et
100 Go de trafic par mois, soit environ 300 premières ouvertures par projet.

## L'index du coffre : pourquoi pas R2

R2 est déjà en place, mais il ne sert que la référence. `tools/preparer-pages-r2.mjs` ne lit qu'un
descripteur et écrit chaque adresse dans la fonction publiée, dans la limite de 100 routes. Notre
clé R2 est en lecture seule, et les objets sont déposés à la main (`docs/release-policy.md`). Un
index y demanderait une clé d'écriture et une fonction modifiée.

La liste écrite dans la coquille n'a pas ces besoins. Elle se relit dans une PR, elle est épinglée
avec le reste, et elle se lit hors connexion. Son prix : ajouter un projet demande de republier la
coquille. R2 redevient utile si les pages de GitHub deviennent trop petites ou trop lentes.

## Ce que l'étape qui signe doit contrôler

- Elle choisit la révision dans le dépôt de préparation, et vérifie qu'elle appartient à la branche
  principale du projet d'origine. Une adresse de dépôt sert aussi les commits de ses fourches.
- Elle relit le numéro du projet auprès de GitHub, et s'arrête s'il diffère de celui du dépôt de
  préparation.
- Elle relit le schéma et les paramètres (ADR 0060) dans la source, à cette révision.
- Elle n'extrait de la fabrication que des fichiers ordinaires, aux noms attendus : ni lien
  symbolique, ni chemin qui remonte.
- Elle recalcule chaque empreinte, et refuse un instantané dont une seule des valeurs liées diffère
  (ADR 0058 § 2). La maquette n'en contrôle que deux, le système et la ligne de commande, et ne
  recopie pas les paramètres.
- Elle compare la version à celle que le dépôt publie déjà, dans le groupe qui publie, donc une
  seule à la fois.
- La fabrication n'écrit pas dans un cache partagé. `distribuer-application.yml` en déclare un pour
  npm : le lot 1 doit le fermer.

Un durcissement du coffre resterait utile : refuser un plancher supérieur à la version **avant** de
le ranger.

## Mises à jour, licences et retrait

- **Mise à jour.** `distribuer-application.yml` passe `--retirer-precedent`. Le coffre ne trouve
  donc plus la version précédente, et une mise à jour qui change le schéma ne peut pas être remise à
  « Plus tard » (ADR 0042). Le lot 5 le corrige avant la deuxième version d'un projet.
- **L'auteur publie ensuite lui-même.** Les coffres neufs prennent la sienne, dès que la liste
  change. Les coffres existants restent sur notre dépôt, et n'ont de nouvelles versions que si nous
  continuons d'en préparer.
- **Licences.** Les fichiers de licence à la racine du projet ne sont pas exclus du paquet. Ceux de
  `vendor/` le sont. Pour une licence à partage, il faudrait publier à côté de chaque version la
  source exacte et ses modifications. Le système Debian et le noyau que nous distribuons déjà posent
  la même question.
- **Secrets.** L'instantané est une copie de la mémoire après le premier démarrage (ADR 0058). Un
  secret que la fabrication ne reconnaît pas peut s'y trouver aussi.

## La question à poser à GitHub

À envoyer par le propriétaire, au support de GitHub, avant la voie 2 ou 3. Nous ne l'avons pas
envoyée.

> Hello, I maintain a public open-source project, `pinfada/railsbox-vault`. It packages existing
> open-source Rails applications so that they run locally in a browser. For each application, a
> dedicated public repository holds a workflow that packages that application, signs the result with
> an artifact attestation, and publishes it on GitHub Pages. Each run takes up to 17 minutes.
>
> 1. Is this use allowed on standard GitHub-hosted runners under the Actions terms, when I start
>    each run myself?
> 2. Would it still be allowed if a visitor of our web page could start a run, with a daily cap, in
>    our account?
> 3. Would it be allowed if our GitHub App created such a repository in the visitor's own account,
>    at their request, and the run happened there?
