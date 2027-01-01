# ADR 0067 — Fabriquer une application depuis le coffre : un atelier du projet construit et signe, la personne n'ouvre pas GitHub

- Statut : **proposé**. Il devient accepté par sa fusion, que le propriétaire décide (frontière de
  confiance). Rien n'est codé dans le produit.
- Date : 2027-01-01
- Numéro : 0067 (0065 est porté par la PR #575, 0066 par la PR #594)
- Issue : [#597](https://github.com/pinfada/railsbox-vault/issues/597), qui débloque
  [#598](https://github.com/pinfada/railsbox-vault/issues/598)
- **Amenderait** l'[ADR 0059](0059-la-distribution-signee-sans-cle-par-l-editeur.md) : § 2 (un
  signataire de plus, l'atelier) et § 8 (un emplacement de plus pour le relais). Les règles de
  l'auteur qui publie lui-même ne changent pas.
- **Déclenche** la condition de réouverture de l'[ADR 0018](0018-isolation-entre-applications.md), «
  une seconde application est publiée » (décision 2).
- Preuves, sources et écrans détaillés :
  [dossier d'essai](../../tools/essai-fabrication-depuis-le-coffre/README.md)

Le propriétaire peut lire d'abord la dernière partie, [« Pour décider »](#pour-décider).

## Contexte

Ouvrir une application demande aujourd'hui que **son auteur** ajoute un fichier à son dépôt, règle
GitHub Pages et publie une étiquette. Le propriétaire veut que la personne désigne un projet GitHub
public dans le coffre, et que la fabrication se fasse sans autre geste. Le moteur existe
(`distribuer-application.yml`). Il manque qui le lance, qui signe et où le résultat est rangé.

## Décision 1 — Un atelier du projet fabrique, et un bouton du coffre le lance

|                          | A. Atelier, bouton du coffre                                         | B. Atelier, formulaire GitHub pré-rempli                          | C. Connexion à GitHub, copie chez la personne                                    |
| ------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Ce que vit la personne   | Elle colle l'adresse, appuie sur « Préparer », attend dans le coffre | Elle passe par une page GitHub, se connecte, valide, puis revient | Elle se connecte, installe une application GitHub, accepte des droits d'écriture |
| Compte GitHub            | Non                                                                  | Oui                                                               | Oui                                                                              |
| À héberger               | Un dépôt public, une fonction chez Cloudflare, déjà notre hébergeur  | Un dépôt public                                                   | Une application GitHub et une fonction pour son secret                           |
| Minutes de CI            | 11 à 17 par fabrication, gratuites sur un dépôt public               | Les mêmes                                                         | Les mêmes, sur le compte de la personne                                          |
| Abus, et sa borne        | Tout visiteur peut demander : plafonds ci-dessous                    | Il faut un compte ; mêmes plafonds                                | Chacun use son propre quota                                                      |
| Secret, et où il vit     | Un jeton limité à l'atelier, chez Cloudflare                         | Aucun                                                             | Un jeton qui écrit dans le code de la personne, présent dans la page             |
| Signature dans le coffre | Règle nouvelle (décision 4)                                          | La même règle nouvelle                                            | Règle actuelle, inchangée                                                        |

**Proposition : A.** C'est la seule où la personne n'ouvre pas GitHub. B utilise le même atelier :
il reste une porte de secours sans secret. C attend les dépôts privés, après le MVP.

**Les plafonds de A** : une fabrication par révision d'un projet, trois à la fois, vingt par jour,
soixante minutes au plus. Ils se lisent dans la liste des fabrications de l'atelier, sans base de
données. Un abus peut donc épuiser la journée des autres. Il ne crée pas de facture.

## Décision 2 — D'abord une liste fermée de projets

Deux obstacles interdisent d'ouvrir tout de suite l'atelier à n'importe quel projet.

**Les conditions de GitHub.** Elles demandent de ne pas employer Actions « as part of a serverless
application », ni pour une activité sans rapport avec le projet du dépôt
([texte](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions)).
Un atelier qui fabrique le projet de n'importe qui, sur demande d'une page web, ressemble à ce cas.
La sanction possible va jusqu'à la suspension du compte, **qui porte tout le projet**. Nous ne
savons pas si GitHub l'accepterait. B a le même obstacle. C paraît plus conforme, sans certitude.

**L'isolation entre applications.** Un navigateur ne tient aujourd'hui qu'un coffre, et toutes les
applications s'affichent depuis la même adresse. Une application hostile pourrait y laisser un piège
pour celle que la personne ouvrirait ensuite. L'ADR 0018 l'acceptait parce qu'une seule application
était publiée. Sa règle, une adresse par application et une coquille republiée à chaque ajout, ne
convient pas à un atelier qui en fabrique à la demande : il faudra un nouvel ADR.

**Proposition** : une liste fermée de projets, choisis par le propriétaire. L'atelier éprouve alors
notre propre outil avec des applications de confiance. Un projet hors liste est refusé avec une
phrase claire. L'ouverture à tout projet attend une réponse écrite de GitHub **et** ce nouvel ADR.

## Décision 3 — Ce que l'atelier reçoit, et ce qu'il isole

1. **Il ne reçoit qu'un nom de projet.** Il choisit lui-même la révision : la tête de la branche par
   défaut. GitHub sert, à l'adresse d'un dépôt, des commits qui ne vivent que dans la fourche d'un
   inconnu. Nous l'avons constaté. Une révision fournie par le demandeur ferait signer le code d'un
   autre sous le nom du projet.
2. **Il travaille en trois temps, sur trois machines.** _Désigner_ relève le numéro du dépôt, la
   révision et la licence. _Fabriquer_ exécute le code inconnu, sans secret, sans droit d'écriture,
   sans identité de signature et sans cache partagé (`cache-mode: none`). _Signer et publier_
   n'exécute rien de ce qu'il reçoit : il recalcule les empreintes, et écrit lui-même le numéro du
   dépôt et le rang de la fabrication.
3. **Il vit dans un dépôt à part.** Dans `railsbox-vault`, le même jeton saurait aussi demander
   notre workflow de publication.

## Décision 4 — Qui signe, ce que le coffre épingle, ce que la personne lit

**L'atelier signe.** Son identité est écrite dans la coquille, jamais lue dans un lien. Le coffre
épingle **deux choses** : l'atelier, et le numéro du dépôt d'origine. La seconde est indispensable,
car la signature est la même pour toutes les applications de l'atelier. L'essai montre que le code
actuel, s'il n'épinglait que l'atelier, accepterait une application à la place d'une autre avant la
première installation.

- **Liaison au volume.** L'identité de l'application devient `gh-<numéro du dépôt>`. Le refus «
  application étrangère » (ADR 0042) joue alors tel quel, même pour un dépôt recréé sous le même
  nom.
- **Plancher.** La version est le rang de la fabrication, `41.0.0` puis `42.0.0`. Elle monte
  toujours, donc le plancher signé garde son effet. Si l'atelier était recréé, le rang repartirait à
  un, et les coffres refuseraient.
- **Référence signée.** C'est la branche principale de l'atelier, et non plus une étiquette.
- **L'auteur passe devant.** S'il publie lui-même une distribution signée, un coffre neuf prend la
  sienne. Un coffre déjà créé ne change jamais de signataire.

Ce que la personne lit, à la place de « Éditeur vérifié » :

> **Application : github.com/joelgaff/home-hq** (dépôt n° 1427290758).
>
> Préparée par l'atelier RailsBox Vault à partir du code public de ce projet. **Son auteur ne l'a ni
> préparée ni vérifiée.** Vérifiez que c'est bien le projet que vous voulez.

## Décision 5 — Où c'est publié, et comment le coffre le retrouve

Chaque fabrication devient une **livraison** (« release ») du dépôt de l'atelier, rangée sous le
numéro du dépôt d'origine. Une distribution pèse environ 205 Mo. GitHub Pages plafonne un site à 1
Go, soit quatre applications. Les livraisons n'ont pas de limite annoncée de taille totale ni de
débit, et l'atelier y écrit sans secret de plus. Le relais devra suivre **une** redirection, vers le
seul hôte de téléchargement de GitHub.

Le coffre cherche dans cet ordre : la distribution de l'auteur, celle de l'atelier, une fabrication
en cours. Il ne propose de fabriquer que si rien n'existe. Si le projet avance, une nouvelle version
n'est fabriquée que sur demande. Les coffres existants la reçoivent comme une mise à jour ordinaire
(ADR 0042).

## Décision 6 — L'attente et l'échec

Le coffre annonce un quart d'heure à vingt minutes, puis montre l'étape en cours. L'attente comprend
la file de GitHub, 4 min 21 s dans l'essai, sans doute parce que la CI de ce dépôt occupait les
machines. Les vingt travaux simultanés d'un compte gratuit seraient partagés avec l'atelier. La
personne peut fermer la page : désigner le même projet la ramène au même endroit. Un échec n'est pas
rejoué tant que le projet n'a pas changé.

L'atelier publie un **code** pris dans une liste fermée. La phrase appartient à la coquille, qui
n'affiche jamais un texte venu de la fabrication : projet introuvable ou privé, sans application
Rails, sans licence libre, secret trouvé dans le code, version de Ruby non prise en charge,
construction en échec, atelier complet pour aujourd'hui.

## Décision 7 — L'auteur qui n'a rien demandé

- **Licence.** Sans licence libre reconnue, rien n'est fabriqué : le droit d'auteur réserve alors la
  copie. `home-hq` est sous licence MIT, qui permet la redistribution avec sa notice. Son auteur n'a
  pas été consulté.
- **Secrets.** La fabrication refuse déjà ceux qu'elle reconnaît. Elle n'en voit pas tous. Une copie
  publiée resterait chez nous après leur retrait du dépôt d'origine.
- **Retrait.** L'auteur écrit sur le dépôt de l'atelier. Le propriétaire supprime la livraison et
  ajoute le numéro du dépôt à une liste d'exclusion. Les coffres déjà créés continuent de marcher.

## Ce que gagne un attaquant

| Attaque                                         | Ce qu'il gagne                                                                                     | Ce qui le borne                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Dépôt hostile                                   | Son application tourne dans le coffre de qui l'a choisie, et lit ce que la personne y met          | La liste fermée (décision 2), aucun réseau dans la machine               |
| Code inconnu pendant la fabrication             | Il peut fausser **sa propre** distribution                                                         | Aucune identité, aucun secret, aucun cache sur cette machine             |
| Nom voisin (`joelgaf/home-hq`)                  | Rien tant que la liste est fermée ; ensuite, il est fabriqué comme un autre                        | La liste, puis la lecture du nom                                         |
| Dépôt supprimé puis recréé                      | Les nouveaux coffres                                                                               | Le numéro : les coffres existants refusent                               |
| Commit d'une fourche                            | Rien                                                                                               | La révision n'est jamais fournie par le demandeur                        |
| Jeton de la fonction volé                       | Lancer, annuler ou effacer des fabrications                                                        | Il ne signe pas et ne publie pas                                         |
| **Atelier ou compte du propriétaire compromis** | **Une version piégée signée pour toutes les applications de l'atelier**, ou un plancher qui bloque | Dépôt dédié, branche protégée, actions épinglées. Le risque reste entier |

La dernière ligne est le vrai prix. Avec l'ADR 0059, un auteur compromis touche une application.
Avec un atelier, un seul compte les touche toutes.

## Ce qui est prouvé, lu, et non établi

- **Prouvé par l'essai.** Notre fixture a été désignée, lancée par l'API, fabriquée et relue en 18
  min 35 s. Le coffre la refuse telle quelle, car elle n'est pas signée. Il l'accepte avec une
  signature **simulée**. Une signature réelle n'est acceptée que pour notre `v1.1.0`, déjà publiée.
- **Lu dans les documentations.** Les droits exigés, les quotas, les conditions de GitHub et les
  tarifs. Les adresses sont dans le dossier d'essai.
- **Non établi.** Une vraie signature par un atelier : elle demande un dépôt, un workflow et une
  règle du coffre qui n'existent pas. La réponse de GitHub sur ses conditions. L'accord de l'auteur
  de `home-hq`. Le relais lisant une livraison GitHub de 120 Mo.

## Écarté

- **Notre propre machine de fabrication.** Elle échappe aux conditions d'Actions, mais la signature
  sans clé de l'ADR 0059 exige une machine de GitHub. Il faudrait garder une clé secrète.
- **GitHub Pages et R2 pour publier.** Pages est trop petit. R2 offre 10 Go, puis coûte 0,0185 $ par
  Go et par mois, et demande un secret d'écriture de plus. Il reste le repli si GitHub juge nos
  téléchargements excessifs.

## Découpage proposé de #598

Aucun de ces tickets n'est créé avant l'accord du propriétaire.

| Lot | Ticket                                                                                              | Territoire                                                                                                                             | Dépend de                     |
| --- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 1   | **L'atelier** : désigner, fabriquer, signer, publier ; liste fermée ; codes d'échec                 | Le dépôt neuf de l'atelier, `tools/publier-distribution-signee.mjs`                                                                    | Gestes 1 et 2 du propriétaire |
| 2   | **Le coffre accepte l'atelier** : identité, numéro du dépôt d'origine, texte de l'écran de création | `src/coquille/identite-editeur.mjs`, `epinglage-editeur.mjs`, `distribution-signee.mjs`, `creation-epinglage.mjs`                      | #583 fusionnée                |
| 3   | **Le relais lit les livraisons de l'atelier**                                                       | `src/coquille/lien-distribution.mjs`, `relais-distribution.mjs`, `tools/pages-distributions-route.mjs`, `tools/reserve/sw-coquille.js` | Lot 2                         |
| 4   | **L'écran « Choisir mon projet »** : désignation, refus, projet déjà prêt                           | `public/index.html`, `public/coquille/`, un module neuf de `src/coquille/`                                                             | Lots 2 et 3, #583 et #585     |
| 5   | **Le bouton « Préparer »** : lancer, suivre, expliquer un échec                                     | Une fonction neuve sous `tools/`, `tools/preparer-pages-r2.mjs`, l'écran du lot 4                                                      | Lots 1 et 4, geste 3          |
| 6   | **L'épreuve de bout en bout**, chronométrée, de l'écran de choix à la réouverture                   | `tests/e2e/`                                                                                                                           | Lots 1 à 5                    |

Les lots 1 et 2 peuvent avancer ensemble. Après le lot 4, un projet préparé d'avance s'ouvre déjà
sans geste de développeur, sans jeton et sans fonction nouvelle.

## Pour décider

**Ce qui sera vrai.** La personne colle l'adresse d'un projet GitHub dans le coffre. S'il est prêt,
il s'ouvre. Sinon elle appuie sur « Préparer », attend entre un quart d'heure et vingt minutes, et
l'application s'ouvre. Elle n'a pas besoin de compte GitHub.

**Ce qui ne sera pas encore vrai.** Seuls les projets de votre liste seront acceptés. Un navigateur
ne garde qu'un coffre, donc une application à la fois.

| Choix                                                      | Ce qu'il coûte                                          | Sa limite                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------- |
| **A. Un atelier à nous, lancé par un bouton du coffre**    | Rien par mois aujourd'hui. Un dépôt et un jeton à créer | Un seul compte, le vôtre, répond de toutes les applications |
| **B. Le même atelier, lancé depuis une page GitHub**       | Rien par mois. Aucun jeton                              | La personne doit avoir un compte GitHub et y faire un geste |
| **C. La personne se connecte et fabrique dans son compte** | Une application GitHub à créer et à maintenir           | Compte obligatoire, et droit d'écrire dans ses projets      |

Second choix, quels projets accepter :

| Choix                                  | Ce qu'il coûte                                             | Sa limite                                                                                  |
| -------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Une liste que vous tenez**           | Une ligne à ajouter par projet                             | Une personne dont le projet n'y est pas ne peut pas l'ouvrir                               |
| **Tout projet public, dès maintenant** | Un risque de suspension de votre compte GitHub, non mesuré | Une application malveillante pourrait piéger celle ouverte ensuite dans le même navigateur |

**Recommandation.** Choisir A, avec une liste que vous tenez pendant tout le MVP. Demander dès
maintenant à GitHub si l'atelier pourra s'ouvrir à tous.

**Ce que le propriétaire aurait à faire.**

1. Créer un dépôt public pour l'atelier et protéger sa branche principale.
2. Choisir la liste des premiers projets, et écrire à l'auteur de `home-hq` avant de publier sa
   copie. La licence le permet sans accord ; le prévenir est une question de correction.
3. Créer un jeton limité à ce dépôt et au droit « Actions », puis le ranger chez Cloudflare.
4. Envoyer à GitHub la question dont le texte est dans le dossier d'essai.

### Ce que le propriétaire accepte

En fusionnant cet ADR, le propriétaire accepte que :

- une application soit préparée et signée par nous, sans que son auteur l'ait demandé ni vérifiée,
  et que le coffre le dise ;
- son compte GitHub devienne la clé de toutes ces applications : s'il est piraté, une version piégée
  peut être proposée à tous leurs coffres ;
- seuls les projets de sa liste soient acceptés, jusqu'à la réponse de GitHub et au nouvel ADR sur
  l'isolation ;
- un projet sans licence libre soit refusé, même si la personne en est l'auteur ;
- une application retirée à la demande de son auteur continue de marcher dans les coffres existants.
