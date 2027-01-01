# ADR 0067 — Ouvrir un projet GitHub depuis le coffre : une liste fermée de projets préparés d'avance

- Statut : **proposé**. Il devient accepté par sa fusion, que le propriétaire décide (frontière de
  confiance). Rien n'est codé dans le produit.
- Date : 2027-01-01
- Numéro : 0067 (0065 est porté par la PR #575, 0066 par la PR #594)
- Issue : [#597](https://github.com/pinfada/railsbox-vault/issues/597), qui débloque
  [#598](https://github.com/pinfada/railsbox-vault/issues/598)
- **Amenderait** l'[ADR 0059](0059-la-distribution-signee-sans-cle-par-l-editeur.md), aux points
  listés plus bas. **Dérogerait** à l'[ADR 0018](0018-isolation-entre-applications.md) (décision 5).
- Preuves, sources, attaques et pistes détaillées :
  [dossier d'essai](../../tools/essai-fabrication-depuis-le-coffre/README.md)

Le propriétaire peut lire d'abord la dernière partie, [« Pour décider »](#pour-décider).

## Contexte

Ouvrir une application demande aujourd'hui que **son auteur** ajoute un fichier à son dépôt, règle
GitHub Pages et publie une étiquette. Le propriétaire veut que la personne désigne son projet GitHub
dans le coffre, sans geste de développeur.

Deux obstacles empêchent d'accepter tout projet dès maintenant : les conditions d'usage de GitHub
Actions, et l'adresse unique d'où s'affichent toutes les applications. Une liste fermée réduit les
deux. Mais le propriétaire fait alors un geste par projet : autant préparer l'application à ce
moment-là.

## Décision 1 — Pour le MVP, chaque projet de la liste est préparé d'avance

Le propriétaire prépare, signe et publie l'application. La personne colle l'adresse du projet, et
l'application s'ouvre. Il n'y a ni bouton pour fabriquer, ni jeton, ni fonction nouvelle, ni
attente. Une version demande 11 à 17 minutes de machine, gratuites sur un dépôt public, au moment
que le propriétaire choisit.

**Ce qu'on y perd.** Un projet hors liste ne s'ouvre pas. Une nouvelle version n'arrive que lorsque
le propriétaire la prépare. Le parcours d'attente et d'échec n'est pas éprouvé pendant le MVP.

Les deux autres voies, un bouton « Préparer » et la fabrication dans le compte de la personne,
viennent [après le MVP](#après-le-mvp). Le dossier d'essai les compare écran par écran.

## Décision 2 — Un dépôt de préparation par projet, et la signature ne change pas

Chaque projet reçoit un petit dépôt public chez nous, par exemple `pinfada/coffre-home-hq`. Il
contient le workflow du guide de publication, et un fichier qui nomme le projet d'origine, son
numéro et la révision choisie. Le propriétaire publie l'étiquette `v1.0.0` : l'application est
fabriquée, signée et publiée sur les pages de ce dépôt.

Pour le coffre, c'est un éditeur ordinaire de l'ADR 0059. **Il l'accepte déjà** : notre dépôt
d'essai de décembre, publié de cette façon, passe le code actuel avec sa vraie signature.

Un dépôt commun à tous les projets est écarté. Sa signature serait la même pour toutes les
applications, et le code actuel les laisserait s'échanger avant l'installation.

L'identité de l'application est `gh-<numéro du projet d'origine>`. Si ce projet change, le refus «
application étrangère » (ADR 0042) joue tel quel. La personne lit, à la place de « Éditeur vérifié »
:

> **Application : github.com/joelgaff/home-hq** (dépôt n° 1427290758).
>
> Préparée par RailsBox Vault à partir du code public de ce projet. **Son auteur ne l'a ni préparée
> ni vérifiée.** Vérifiez que c'est bien le projet que vous voulez.

## Décision 3 — L'étape qui signe écrit elle-même ce qui engage le coffre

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

## Décision 4 — La liste décide, jamais une panne

La liste est un fichier de la coquille, publié et épinglé avec elle. Chaque entrée porte le nom et
le numéro du projet, puis le nom et le numéro de son dépôt de préparation. Le coffre n'appelle donc
jamais `api.github.com` et ne dépend d'aucun quota partagé. Il lit la version disponible dans
`latest.json`, par le relais, comme aujourd'hui. Un index sur R2 n'apporterait rien ici : notre clé
de publication ne sait qu'y lire.

1. **Projet de la liste.** Le coffre lit son dépôt de préparation, et lui seul. Le nom et le numéro
   signés doivent être ceux du projet demandé.
2. **Adresse en panne.** Le coffre dit que le projet est « momentanément injoignable ». Il n'essaie
   aucune autre adresse.
3. **Projet absent de la liste.** Le coffre dit qu'il n'est « pas encore proposé ».
4. **L'auteur publie lui-même.** Le propriétaire met le dépôt de l'auteur dans la liste. Un coffre
   déjà créé garde son signataire.

`home-hq` n'attend donc pas #600. Si le coffre cherche un jour l'adresse de l'auteur avant la nôtre,
il ne passera à la nôtre que sur une absence certaine (404) ou une redirection que le relais nomme
comme telle, et il le dira. Une panne (502, délai dépassé) n'y suffira jamais. Aujourd'hui, le
relais confond redirection et panne : #600 devra les séparer.

## Décision 5 — Une seule adresse d'affichage, par dérogation à l'ADR 0018

L'ADR 0018 demande une adresse par application dès la deuxième. Nous proposons d'y **déroger pour la
liste fermée, et pour elle seule**.

- **Ce que les applications partagent** : ce que leurs pages rangent dans le navigateur
  (`localStorage`, IndexedDB, caches, cookies posés par script). Un navigateur ne tient qu'un
  coffre, donc elles se succèdent. L'une peut laisser un brouillon en clair, ou un piège, que la
  suivante trouvera.
- **Ce qu'elles ne partagent pas** : le volume chiffré, la phrase et la session Rails.
- **Ce que coûterait la règle** : un site de plus par application, une republication de la coquille
  à chaque ajout, et l'extension de l'[ADR 0063](0063-origines-applicatives-de-la-publication.md),
  qui ne connaît qu'un couple d'adresses.
- **Quand la dérogation tombe** : dès qu'un projet que le propriétaire n'a pas choisi est accepté,
  ou dès qu'un navigateur peut tenir deux coffres.

Le lien direct d'un auteur quelconque s'affiche déjà depuis cette adresse. C'est un défaut
antérieur, suivi dans #603, que cet ADR ne corrige pas.

## Décision 6 — L'auteur qui n'a rien demandé

- **Licence.** Le MVP n'accepte que les licences permissives (MIT, BSD, Apache, ISC). Leur texte
  reste dans l'application distribuée. Les licences à partage (GPL, AGPL) attendent un examen, car
  il faut offrir la source correspondante. Sans licence, rien n'est préparé.
- **Secrets.** La fabrication refuse ceux qu'elle reconnaît, pas tous. L'instantané publie aussi la
  mémoire du premier démarrage.
- **Retrait.** À la demande de l'auteur, le propriétaire retire le projet de la liste et ferme ses
  pages. Les coffres déjà créés continuent, sans mise à jour.

## Ce que gagne un attaquant

| Attaque                                    | Ce qu'il gagne                                                                                                                                                            | Ce qui le borne                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Projet hostile                             | Il lit ce que la personne met dans cette application, et peut piéger le stockage partagé                                                                                  | Le choix du propriétaire ; aucun réseau dans la machine               |
| Code inconnu sur nos machines de CI        | Pendant une heure, avec un accès au réseau, il peut miner ou attaquer **au nom du compte du propriétaire**, un motif de suspension. Il fausse aussi sa propre application | La liste, la révision choisie, la décision 3                          |
| Relais qui ment, nom échangé, dépôt recréé | Rien de plus qu'aujourd'hui : refuser, ou servir une ancienne version signée                                                                                              | Nom et numéros signés, comparés à la liste                            |
| Jeton volé                                 | Rien, il n'y en a pas. Avec le bouton : effacer nos compteurs d'abus, occuper notre CI, rejouer d'anciennes fabrications                                                  | Ne pas ajouter le bouton ; la version strictement croissante          |
| **Compte du propriétaire compromis**       | **Une version piégée pour tous les projets de la liste**                                                                                                                  | Étiquettes protégées, double authentification. Le risque reste entier |

## Ce qui change dans l'ADR 0059

- **§ 2, épinglage** : pour un projet de la liste, le numéro attendu vient de la liste, et non de la
  première signature lue. Le texte de création change.
- **§ 2, descripteur** : il nomme le projet d'origine, et le coffre le compare.
- **§ 4, plancher** : l'étape qui signe l'écrit, depuis le dépôt de préparation.
- **§ 6, lien** : l'adresse d'un projet de la liste mène à son dépôt de préparation.
- **Restent tels quels** : le fichier scellé `VLTEPN01` et ses cinq champs, la référence
  `refs/tags/vX.Y.Z` égale à la version, et le refus de toute redirection (§ 8). Un atelier commun
  obligerait à rouvrir chacun de ces points.

## Après le MVP

**Le bouton « Préparer »** éviterait au propriétaire de lancer chaque version. Il ajoute un jeton à
garder, une fonction, et un déclenchement par des inconnus que les conditions de GitHub semblent
viser (« serverless application »). Il n'ouvre aucun projet de plus : nous ne le recommandons pas.

**La fabrication dans le compte de la personne est la cible.** C'est la seule voie vers « son projet
» qui n'engage pas le compte du propriétaire. Elle crée chez la personne le même dépôt de
préparation, avec la même signature. Le jeton reste dans une fonction, jamais dans la page. La
personne doit avoir un compte GitHub et accepter que notre application crée des dépôts et les
administre, workflow et pages compris. L'isolation reste à régler avant : il faudra un ADR qui donne
une adresse à chaque application.

## Prouvé, lu, non établi

- **Prouvé.** Par le relais publié et sans rien simuler, le coffre accepte une application signée
  par un dépôt à part, et ses 324 Mo sont conformes. Il la refuse si un autre numéro de dépôt est
  attendu. Dans un autre passage, une application désignée par l'adresse de son dépôt a été
  fabriquée en 10 min 42 s.
- **Lu.** Les droits, les quotas, les tarifs et les conditions de GitHub.
- **Non établi.** Ces deux moitiés réunies dans un vrai dépôt de préparation ; l'étape qui signe,
  qui n'existe qu'en maquette ; l'avis de GitHub ; l'accord de l'auteur de `home-hq`.

## Découpage proposé de #598

Aucun ticket n'est créé avant l'accord du propriétaire.

| Lot | Ticket                                                                                                                                   | Territoire                                                                                    | Dépend de                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1   | **Préparer et signer un projet** : modèle de dépôt, étape qui signe (décision 3)                                                         | `tools/preparer-un-projet/` (neuf), `tools/publier-distribution-signee.mjs`, un guide neuf    | Geste 2 pour la première publication  |
| 2   | **Le coffre connaît la liste** : lecture, comparaison, texte de création                                                                 | `src/coquille/projets-prepares.mjs` (neuf), `creation-epinglage.mjs`, `lien-distribution.mjs` | Rien                                  |
| 3   | **L'écran « Choisir mon projet »** et ses refus                                                                                          | `public/index.html`, `public/coquille/`, `src/coquille/textes-du-parcours.mjs`                | Lot 2, #583 et #585                   |
| 4   | **L'épreuve de bout en bout**, jusqu'à la réouverture et la restauration                                                                 | `tests/e2e/`                                                                                  | Lots 1 à 3                            |
| 5   | **Garder « Plus tard »** : la fabrication retire la version précédente, et une mise à jour qui change le schéma ne peut plus être remise | `.github/workflows/distribuer-application.yml`, `tools/paquet/`                               | Avant la deuxième version d'un projet |

**Le plus petit ensemble à essayer : les lots 1, 2 et 3, avec un seul projet préparé.** Les lots 1
et 2 peuvent avancer ensemble.

## Pour décider

**La personne désigne un projet de votre liste, pas n'importe lequel.** Vous aviez demandé « son
projet GitHub » : ce MVP ne le permet pas encore.

**Ce qui sera vrai.** Elle colle l'adresse d'un projet de la liste, et l'application s'ouvre. Elle
n'a pas besoin de compte GitHub et n'attend aucune fabrication.

| Choix                                              | Ce qu'il coûte                                                                   | Sa limite                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Préparer d'avance les projets d'une liste**      | Rien par mois. Un dépôt à créer par projet, une publication à lancer par version | Un projet hors liste ne s'ouvre pas                     |
| **Ajouter un bouton « Préparer »**                 | Un jeton à garder, une fonction à maintenir                                      | Toujours la liste, et 15 à 20 minutes d'attente         |
| **Fabriquer dans le compte GitHub de la personne** | Une application GitHub à créer, et d'abord une adresse par application           | Compte obligatoire, et des droits d'écriture à accepter |

**Recommandation.** Préparer d'avance deux ou trois projets pour le MVP. Viser ensuite la
fabrication dans le compte de la personne, pour tenir la demande d'origine.

**Ce que le propriétaire aurait à faire.**

1. Choisir les projets : un projet à vous d'abord, puis `home-hq` quand ses courriels marcheront
   (#592), après avoir prévenu son auteur.
2. Autoriser la création d'un dépôt public par projet, avec ses pages et ses étiquettes protégées.
   Il n'y a rien de neuf à créer chez Cloudflare.
3. Approuver une publication de la coquille à chaque ajout dans la liste, comme aujourd'hui.

### Ce que le propriétaire accepte

- Seuls les projets de sa liste s'ouvrent depuis l'écran de choix. Un projet sous GPL ou sans
  licence est refusé pendant le MVP.
- Une application est préparée et signée par nous, sans que son auteur l'ait demandé ni vérifiée. Le
  coffre le dit.
- **Par dérogation à l'ADR 0018**, les applications de la liste s'affichent depuis la même adresse.
  Chacune peut lire ou effacer ce que la précédente a laissé dans le navigateur.
- Le code des projets choisis, dépendances comprises, s'exécute sur des machines de GitHub au nom de
  son compte. Préparer un projet dans son propre dépôt nous paraît conforme aux conditions de
  GitHub, qui ne l'a pas confirmé.
- Son compte GitHub devient la clé de ces applications. S'il est piraté, une version piégée peut
  être proposée à tous leurs coffres.
- Une application retirée continue de marcher dans les coffres existants.
