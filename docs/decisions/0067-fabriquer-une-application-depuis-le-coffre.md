# ADR 0067 — Ouvrir un projet GitHub depuis le coffre : une liste fermée de projets publiés d'avance

- Statut : **accepté** par le propriétaire le 01/01/2027, **réduit pour le MVP**
  ([décisions](https://github.com/pinfada/railsbox-vault/issues/446#issuecomment-8278552674), partie
  2). Rien n'est codé dans le produit.
- Date : 2027-01-01
- Numéro : 0067 (0066 est porté par la PR #594)
- Issue : [#597](https://github.com/pinfada/railsbox-vault/issues/597), qui débloque
  [#598](https://github.com/pinfada/railsbox-vault/issues/598)
- **Amende** l'[ADR 0059](0059-la-distribution-signee-sans-cle-par-l-editeur.md), sur un seul point
  au MVP. **Déroge** à l'[ADR 0018](0018-isolation-entre-applications.md) (décision 5).
- Preuves, sources, attaques et pistes détaillées :
  [dossier d'essai](../../tools/essai-fabrication-depuis-le-coffre/README.md)

## Ce que le MVP construit, et ce qui vient après

- **Au MVP : les décisions 1, 4 et 5.** Un seul projet, qui appartient au propriétaire, et qu'il
  publie lui-même depuis son propre dépôt.
- **Après le MVP : les décisions 2, 3 et 6.** Elles décrivent la cible, c'est-à-dire la préparation
  du projet d'un tiers, à commencer par `home-hq`. Aucun ticket du MVP ne les construit.

## Contexte

Ouvrir une application demande aujourd'hui que **son auteur** ajoute un fichier à son dépôt, règle
GitHub Pages et publie une étiquette. Le propriétaire veut que la personne désigne son projet GitHub
dans le coffre, sans geste de développeur.

Deux obstacles empêchent d'accepter tout projet dès maintenant : les conditions d'usage de GitHub
Actions, et l'adresse unique d'où s'affichent toutes les applications. Une liste fermée réduit les
deux.

## Décision 1 — Au MVP, un seul projet, publié par son propriétaire

Le propriétaire publie **un projet à lui, depuis son dépôt**, en suivant le
[guide de publication](../publier-son-application.md). Ce dépôt entre dans la liste (décision 4,
point 4). La personne colle l'adresse du projet, et l'application s'ouvre. Il n'y a ni bouton pour
fabriquer, ni jeton, ni fonction nouvelle, ni attente. Une version demande 11 à 17 minutes de
machine, gratuites sur un dépôt public.

**Ce qu'on y perd.** Le projet d'un tiers ne s'ouvre pas depuis l'écran de choix. Les gestes de
développeur n'ont pas disparu : c'est le propriétaire qui les fait. Le parcours d'attente et d'échec
n'est pas éprouvé.

## Décision 2 — Après le MVP : un dépôt de préparation par projet de tiers

Chaque projet de tiers recevra un petit dépôt public chez nous, par exemple
`pinfada/coffre-home-hq`. Il contiendra le workflow du guide de publication, et un fichier qui nomme
le projet d'origine, son numéro et la révision choisie. Le propriétaire publiera l'étiquette
`v1.0.0` : l'application sera fabriquée, signée et publiée sur les pages de ce dépôt.

Pour le coffre, c'est un éditeur ordinaire de l'ADR 0059. Un dépôt commun à tous les projets est
écarté. Sa signature serait la même pour toutes les applications, et le code actuel les laisserait
s'échanger avant l'installation.

L'identité de l'application sera `gh-<numéro du projet d'origine>`. Si ce projet change, le refus «
application étrangère » (ADR 0042) joue tel quel. La personne lira, à la place de « Éditeur vérifié
» :

> **Application : github.com/joelgaff/home-hq** (dépôt n° 1427290758).
>
> Préparée par RailsBox Vault à partir du code public de ce projet. **Son auteur ne l'a ni préparée
> ni vérifiée.** Vérifiez que c'est bien le projet que vous voulez.

## Décision 3 — Après le MVP : l'étape qui signe écrit elle-même ce qui engage le coffre

La fabrication exécute du code que nous n'avons pas écrit. Elle n'a ni secret, ni identité de
signature, ni cache partagé. L'étape qui signe tourne sur une autre machine et n'exécute rien de ce
qu'elle reçoit. Elle **reconstruit** le descripteur :

- Elle écrit le **nom et le numéro** du projet d'origine, ainsi que la révision.
- De la fabrication, elle ne reprend que l'application et son instantané. Le système, le noyau et la
  ligne de commande viennent d'une image fabriquée sans code tiers.
- Elle lit le **plancher** dans le dépôt de préparation, jamais dans la fabrication, et refuse un
  plancher supérieur à la version. Un plancher piégé bloquerait les coffres existants.
- Elle refuse une version qui n'est pas **strictement supérieure** à la version déjà publiée.
  Relancer une ancienne exécution ne peut donc rien écraser.

**Au MVP, ces contrôles n'existent pas.** Le workflow du guide signe ce que la fabrication a
produit, comme pour tout auteur de l'ADR 0059. Une dépendance piégée du projet peut donc fausser son
application et son plancher.

## Décision 4 — La liste décide, jamais une panne

La liste est un fichier de la coquille, publié et épinglé avec elle. **Au MVP, une entrée porte deux
valeurs : le nom et le numéro du dépôt qui publie.** Un projet de tiers en aura deux de plus, celles
de son dépôt de préparation.

Le coffre n'appelle jamais `api.github.com` et ne dépend d'aucun quota partagé. Il lit la version
disponible dans `latest.json`, par le relais, comme aujourd'hui. Un index sur R2 n'apporterait rien
ici : notre clé de publication ne sait qu'y lire.

1. **Projet de la liste.** Le coffre lit le dépôt qui le publie, et lui seul. Le nom et le numéro
   portés par la signature doivent être ceux de la liste.
2. **Adresse en panne.** Le coffre dit que le projet est « momentanément injoignable ». Il n'essaie
   aucune autre adresse.
3. **Projet absent de la liste.** Le coffre dit qu'il n'est « pas encore proposé ».
4. **L'auteur publie lui-même : c'est le cas du MVP.** Sa signature porte déjà le nom et le numéro
   de son dépôt, donc le descripteur n'a rien à ajouter. L'application garde l'identifiant choisi
   dans son workflow, qui ne doit plus changer ensuite. Le texte actuel, « Éditeur : github.com/…
   (dépôt n° …) », reste exact. Plus tard, si un auteur prend la suite de notre préparation, un
   coffre déjà créé gardera son signataire.

Après le MVP, `home-hq` n'attendra donc pas #600. Si le coffre cherche un jour l'adresse de l'auteur
avant la nôtre, il ne passera à la nôtre que sur une absence certaine (404) ou une redirection que
le relais nomme comme telle, et il le dira. Une panne (502, délai dépassé) n'y suffira jamais.
Aujourd'hui, le relais confond redirection et panne : #600 devra les séparer.

## Décision 5 — Une seule adresse d'affichage, par dérogation à l'ADR 0018

L'ADR 0018 demande une adresse par application dès la deuxième. Le propriétaire accepte d'y
**déroger pour des applications qui lui appartiennent, et pour elles seules**.

- **Ce que les applications partagent** : ce que leurs pages rangent dans le navigateur
  (`localStorage`, IndexedDB, caches, cookies posés par script). Un navigateur ne tient qu'un
  coffre, donc elles se succèdent. L'une peut laisser un brouillon en clair, ou un piège, que la
  suivante trouvera.
- **Ce qu'elles ne partagent pas** : le volume chiffré, la phrase et la session Rails.
- **Ce que coûterait la règle** : un site de plus par application, une republication de la coquille
  à chaque ajout, et l'extension de l'[ADR 0063](0063-origines-applicatives-de-la-publication.md),
  qui ne connaît qu'un couple d'adresses.
- **Quand la dérogation tombe** : dès que le projet d'un autre auteur doit entrer dans la liste,
  `home-hq` compris, ou dès qu'un navigateur peut tenir deux coffres. Il faut alors une nouvelle
  décision, **avant** l'ajout.

Le lien direct d'un auteur quelconque s'affiche déjà depuis cette adresse. Ce défaut antérieur est
tranché à part, dans le MVP : voir #603.

**Note datée du 01/01/2027 (#603)** : le coffre vide désormais le stockage de cette adresse avant
d'ouvrir une autre application ([ADR 0068](0068-vider-le-stockage-applicatif.md)). Le brouillon et
le piège décrits plus haut ne passent plus à la suivante. La dérogation et sa fin ne changent pas.

## Décision 6 — Après le MVP : l'auteur qui n'a rien demandé

- **Licence.** Les licences permissives (MIT, BSD, Apache, ISC) seront admises d'abord. Leur texte
  reste dans l'application distribuée. Les licences à partage (GPL, AGPL) attendent un examen, car
  il faut offrir la source correspondante. Sans licence, rien n'est préparé.
- **Secrets.** La fabrication refuse ceux qu'elle reconnaît, pas tous. L'instantané publie aussi la
  mémoire du premier démarrage. **Cela vaut dès le MVP** : le propriétaire relit son projet avant de
  le publier.
- **Retrait.** À la demande de l'auteur, le propriétaire retire le projet de la liste et ferme ses
  pages. Les coffres déjà créés continuent, sans mise à jour.

## Ce que gagne un attaquant

Au MVP, les deux premières lignes se réduisent aux dépendances du projet du propriétaire, et la
décision 3 ne borne encore rien.

| Attaque                                    | Ce qu'il gagne                                                                                                                                                            | Ce qui le borne                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Projet hostile                             | Il lit ce que la personne met dans cette application, et peut piéger le stockage partagé                                                                                  | Le choix du propriétaire ; aucun réseau dans la machine               |
| Code inconnu sur nos machines de CI        | Pendant une heure, avec un accès au réseau, il peut miner ou attaquer **au nom du compte du propriétaire**, un motif de suspension. Il fausse aussi sa propre application | La liste, la révision choisie, la décision 3                          |
| Relais qui ment, nom échangé, dépôt recréé | Rien de plus qu'aujourd'hui : refuser, ou servir une ancienne version signée                                                                                              | Nom et numéros signés, comparés à la liste                            |
| Jeton volé                                 | Rien, il n'y en a pas. Avec le bouton : effacer nos compteurs d'abus, occuper notre CI, rejouer d'anciennes fabrications                                                  | Ne pas ajouter le bouton ; la version strictement croissante          |
| **Compte du propriétaire compromis**       | **Une version piégée pour tous les projets de la liste**                                                                                                                  | Étiquettes protégées, double authentification. Le risque reste entier |

## Ce qui change dans l'ADR 0059

- **Au MVP, un seul point, § 2, épinglage** : pour un projet de la liste, le numéro attendu vient de
  la liste, et non de la première signature lue.
- **Avec les projets de tiers seulement** : le descripteur nommera le projet d'origine et le coffre
  le comparera (§ 2), le texte de création changera (§ 2), l'étape qui signe écrira le plancher (§
  4), et l'adresse d'un projet mènera à son dépôt de préparation (§ 6).
- **Restent tels quels** : le fichier scellé `VLTEPN01` et ses cinq champs, la référence
  `refs/tags/vX.Y.Z` égale à la version, et le refus de toute redirection (§ 8). Un atelier commun
  obligerait à rouvrir chacun de ces points.

## Après le MVP

**Le bouton « Préparer »** éviterait au propriétaire de lancer chaque version. Il ajoute un jeton,
une fonction, et un déclenchement par des inconnus que les conditions de GitHub semblent viser. Il
n'ouvre aucun projet de plus : nous ne le recommandons pas.

**La fabrication dans le compte de la personne est la cible.** C'est la seule voie vers « son projet
» qui n'engage pas le compte du propriétaire. Elle crée chez la personne le même dépôt de
préparation, avec la même signature. La personne doit avoir un compte GitHub et accepter que notre
application crée des dépôts et les administre, workflow et pages compris. L'isolation reste à régler
avant : il faudra un ADR qui donne une adresse à chaque application.

## Prouvé, lu, non établi

- **Prouvé.** Par le relais publié et sans rien simuler, le coffre accepte une application que notre
  dépôt d'essai a fabriquée, signée et publiée lui-même, et ses 324 Mo sont conformes. C'est la
  forme du MVP. Il la refuse si un autre numéro de dépôt est attendu. Dans un autre passage, une
  application désignée par l'adresse de son dépôt a été fabriquée en 10 min 42 s.
- **Lu.** Les droits, quotas, tarifs et conditions de GitHub.
- **Non établi, pour le MVP.** Le projet du propriétaire, pas encore choisi, se fabrique-t-il sans
  blocage ?
- **Non établi, pour la suite.** Un dépôt qui prépare le projet d'un autre ; l'étape qui signe, qui
  n'existe qu'en maquette ; l'avis de GitHub ; l'accord de l'auteur de `home-hq`.

## Découpage de #598

**Le MVP construit les lots 2, 3 et 4.**

| Lot | Ticket                                                                                                                                   | Territoire                                                                                     | Dépend de                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 2   | **Le coffre connaît la liste** : entrée, numéro attendu, refus                                                                           | `src/coquille/projets-proposes.mjs` (neuf), `src/coquille/creation-epinglage.mjs`              | Rien                                                                     |
| 3   | **L'écran « Choisir mon projet »** et ses refus                                                                                          | `public/index.html`, `public/coquille/`, `src/coquille/parcours.mjs`, `textes-du-parcours.mjs` | Lot 2, #583 et #585                                                      |
| 4   | **L'épreuve de bout en bout**, jusqu'à la réouverture et la restauration                                                                 | `tests/e2e/`                                                                                   | Lots 2 et 3, **et le projet choisi puis publié par le propriétaire**     |
| 5   | **Garder « Plus tard »** : la fabrication retire la version précédente, et une mise à jour qui change le schéma ne peut plus être remise | `.github/workflows/distribuer-application.yml`, `tools/paquet/`                                | À faire avant la deuxième version d'un projet                            |
| 1   | **Hors du MVP. Préparer et signer le projet d'un tiers** (décisions 2 et 3)                                                              | `tools/preparer-un-projet/` (neuf), `tools/publier-distribution-signee.mjs`, un guide neuf     | Reviendra avec `home-hq` : #592, et une nouvelle décision sur l'ADR 0018 |

**Condition du lot 4.** Le projet n'est pas encore choisi, et la plupart des dépôts Rails publics du
propriétaire n'ont pas de licence. Avant ce lot, il choisit le projet, décide de sa licence et
publie lui-même la version `v1.0.0`. Ce dépôt ne doit pas avoir de domaine personnalisé (#600). S'il
sert déjà un site sur ses pages, la publication le remplacera. Personne ne crée de dépôt, n'ajoute
de licence ni ne publie à sa place.

## Pour décider

**Décidé le 01/01/2027. Au MVP, la personne ouvre un seul projet : le vôtre.** Vous aviez demandé «
son projet GitHub » : ce MVP ne le permet pas encore.

**Ce qui sera vrai.** Elle colle l'adresse de ce projet, et l'application s'ouvre. Elle n'a pas
besoin de compte GitHub et n'attend aucune fabrication.

| Choix                                                         | Ce qu'il coûte                                                               | Sa limite                                               |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Publier vous-même un projet à vous** (retenu pour le MVP)   | Rien par mois. Un fichier à ajouter à votre dépôt, une étiquette par version | Un seul projet, le vôtre                                |
| **Préparer d'avance le projet d'un tiers** (ensuite)          | Rien par mois. Un dépôt à créer par projet, une publication par version      | Un projet hors liste ne s'ouvre pas                     |
| **Ajouter un bouton « Préparer »** (non recommandé)           | Un jeton à garder, une fonction à maintenir                                  | Toujours la liste, et 15 à 20 minutes d'attente         |
| **Fabriquer dans le compte GitHub de la personne** (la cible) | Une application GitHub à créer, et d'abord une adresse par application       | Compte obligatoire, et des droits d'écriture à accepter |

**Ce que le propriétaire a à faire.**

1. Remplir la condition du lot 4 : choisir le projet, décider de sa licence, le publier.
2. Approuver une publication de la coquille quand ce projet entre dans la liste, comme aujourd'hui.

### Ce que le propriétaire accepte

- Au MVP, seul son projet s'ouvre depuis l'écran de choix.
- **Par dérogation à l'ADR 0018**, ses applications s'affichent depuis la même adresse. La
  dérogation tombe avant l'ajout du premier projet d'un autre auteur.
- Son compte GitHub est la clé de cette application. S'il est piraté, une version piégée peut être
  proposée à tous ses coffres.
- Une application retirée de la liste continue de marcher dans les coffres existants.

Le premier projet d'un tiers demandera un nouvel accord : application préparée sans l'avis de son
auteur, code d'un inconnu exécuté au nom de son compte, licence, et adresse partagée.
