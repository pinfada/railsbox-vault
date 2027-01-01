# ADR 0068 — Vider le stockage de l'application avant d'en ouvrir une autre

- Statut : **proposé** ; le propriétaire l'accepte à la fusion de la PR #607
- Date : 2027-01-01
- Issues : [#603](https://github.com/pinfada/railsbox-vault/issues/603),
  [#616](https://github.com/pinfada/railsbox-vault/issues/616) · Invariant : `SEC-ORIGIN-001`
- **Complète** l'[ADR 0018](0018-isolation-entre-applications.md) et la décision 5 de
  l'[ADR 0067](0067-fabriquer-une-application-depuis-le-coffre.md). **Change l'ordre** de
  l'[ADR 0028](0028-coquille-de-produit-et-frontiere.md) : le cadre est créé au démarrage de
  l'application, plus au chargement de la page.
- Mesures : [ce que chaque navigateur laisse](../mesures/2027-01-01-vidage-stockage-applicatif.md)

## Contexte

Toutes les applications s'affichent depuis une seule adresse. Sans rien faire, la seconde lit ce que
la première a laissé dans ce navigateur : `localStorage`, IndexedDB, caches, fichiers OPFS, cookies.
L'épreuve le montre sur le produit d'avant, sous Chromium et Firefox : cinq dépôts sur cinq lus.

Le propriétaire a décidé que le coffre vide ce stockage avant d'ouvrir une **autre** application, et
qu'une personne qui rouvre la **même** application ne perd rien.

## Décision 1 — Quand vider

La coquille garde un **repère** : une valeur dans son propre `localStorage`, hors de portée des
applications. Il dit à quelle application appartient le stockage en place.

| Situation                                               | Ce que fait le coffre                     |
| ------------------------------------------------------- | ----------------------------------------- |
| Le coffre vient d'être créé ou restauré                 | Il vide, même si l'application est connue |
| Le repère désigne une autre application                 | Il vide                                   |
| Le dernier vidage n'a pas abouti                        | Il vide                                   |
| Aucun repère, et aucune application installée           | Il vide                                   |
| Le repère désigne cette application                     | Il ne touche à rien                       |
| Aucun repère, mais l'application est **déjà installée** | Il ne touche à rien, et pose le repère    |

La dernière ligne concerne les **coffres créés avant ce changement**. Leur stockage est très
probablement le leur : le vider ferait perdre un brouillon à quelqu'un qui n'a rien demandé.

**L'ordre.** La personne déverrouille, puis démarre. Le coffre tient alors son volume : aucun autre
onglet ne peut ouvrir l'application. Il identifie l'application, vide si besoin, relit, écrit le
repère, et crée seulement ensuite le cadre. « À vider » est écrit avant d'effacer : un onglet fermé
au milieu recommence le vidage au prochain démarrage.

## Décision 2 — Ce qui identifie « une autre application »

- **Coffre lié à un éditeur** (ADR 0059) : le numéro du dépôt GitHub et le fichier de fabrication,
  que la signature porte.
- **Coffre sans éditeur** : `app.id`, celui de l'application installée, sinon celui que l'adresse
  sert.
- **Lien à l'éditeur illisible** : personne. Rien n'est vidé, aucun cadre n'est créé, et le coffre
  refuse avec le motif existant.

Ni la version ni l'étiquette n'en font partie : **une mise à jour ne perd rien**. `app.id` ne suffit
pas pour un coffre lié, parce que chaque auteur choisit le sien.

Le Worker de confiance reçoit l'identité préparée et **refuse de démarrer une autre application**.
Cela ferme le cas où l'adresse change de contenu entre la préparation et le démarrage.

## Décision 3 — Comment vider

La coquille encadre `/cadre/vidage.html`, une page publiée à l'adresse applicative, et lui transfère
un port neuf. La page :

1. demande `/cadre/vider.txt`, **seule réponse** qui porte
   `Clear-Site-Data: "cache", "cookies", "storage"` ;
2. efface par script ce qui reste ;
3. **relit** tout, et ne répond « vide » qu'à ce moment-là.

Il faut les deux voies : chacune laisse quelque chose (mesure). Un mécanisme qui ne se lit pas
compte comme plein.

Chromium ne montre pas l'en-tête à un script. Un hébergeur qui le perdrait ne se verrait donc pas.
La page pose un **témoin** juste avant la demande : s'il est encore là après, elle répond « non ».

**La coquille ne porte jamais cet en-tête** : il effacerait le coffre. La règle de publication le
refuse partout ailleurs que sur ce chemin de cette adresse, et une épreuve le contrôle.

## Décision 4 — En cas d'échec

Aucun cadre n'est créé et rien ne démarre. Le code est
`VAULT_COQUILLE_STOCKAGE_APPLICATIF_NON_VIDE`. L'écran dit que le coffre est intact, et donne trois
gestes, du plus simple au plus coûteux : fermer les autres onglets, réessayer, relancer le
navigateur.

La coquille attend 15 secondes au plus. Cette borne vit de son côté, parce que l'autre peut ne
jamais répondre : un autre onglet tient l'application, ou Firefox est figé.

**Le blocage de Firefox.** Si l'application écrit dans un autre onglet pendant l'effacement, Firefox
fige l'adresse applicative jusqu'à son redémarrage. Vider en tenant le volume retire cette situation
: 32 essais, 32 vidages, aucun blocage. La cause dans Firefox n'est pas établie.

## Décision 5 — Les Workers partagés sont refusés aux applications (#616)

Sous Chromium, un Worker partagé peut survivre cinq minutes à sa dernière page et **réécrire après
le vidage**. Le Service Worker du cadre refuse donc toute demande de destination `sharedworker`
(`CADRE_WORKER_PARTAGE_REFUSE`). Ceux créés depuis un `blob:` étaient déjà bloqués par la politique
du cadre.

**Ce que cela coûte.** Une application Rails qui emploie `SharedWorker` reçoit une erreur à sa
création et perd cette fonction, par exemple une connexion commune à plusieurs onglets.
L'application de référence n'en crée aucun. Les Workers dédiés marchent.

## Ce que gagne un attaquant

- **Une application hostile, ouverte la première**, ne laisse plus rien à lire ni à piéger pour la
  suivante par les mécanismes mesurés.
- **Elle peut appeler `/cadre/vider.txt` elle-même**, depuis un Worker. Elle n'efface que son propre
  stockage, ce qu'elle sait déjà faire.
- **Elle peut empêcher l'application suivante de s'ouvrir** tant qu'un de ses onglets vit. C'est un
  refus dit à l'écran, pas une fuite.
- **Elle ne peut ni lire ni écrire le repère** : il est à l'adresse de la coquille.
- **Deux applications du même éditeur, fabriquées par le même fichier du même dépôt**, ont la même
  identité. Passer de l'une à l'autre demande un coffre neuf, qui vide toujours.

Cela ne remplace pas une adresse par application (ADR 0018) : ce vidage sépare deux applications
**dans le temps**, pas deux applications ouvertes ensemble.

## Limites

- **Un coffre d'avant ce changement** garde son stockage, y compris ce qu'une application encore
  antérieure y aurait laissé. Il a déjà pu le lire.
- **Le repère de création est écrit juste après la création du coffre.** Si le navigateur est coupé
  entre les deux, le repère précédent reste. Seul effet : un coffre recréé pour la **même**
  application retrouve l'ancien stockage de cette application.
- **Effacer les données du coffre dans le navigateur** efface aussi le repère : le coffre suivant
  est neuf, donc il vide.
- **Hors connexion**, la même application se rouvre comme avant. Une autre ne peut pas s'installer
  sans réseau, comme avant.
- **Navigation privée de WebKit** : l'OPFS ne s'y lit pas, donc la page ne répond jamais « vide ».
  Le coffre ne s'y ouvre pas non plus.

## Ce qui est prouvé, ce qui ne l'est pas

- **Constaté**, avec le cloisonnement réel du stockage (#615), sous Chromium et Firefox, par le
  parcours d'une personne : une autre application ne lit rien ; la même retrouve tout ; un coffre
  d'avant ne perd rien ; un vidage raté n'ouvre rien, puis réessayer marche ; un Worker partagé ne
  démarre pas.
- **Constaté sous WebKit** : la page de vidage seule. Aucun coffre ne s'ouvre dans le WebKit de
  Playwright, **et ce WebKit n'est pas Safari**.
- **Remplacé dans ces épreuves** : la machine virtuelle, par un faux serveur Rails.
- **Non établi** : Safari ; la réponse de Cloudflare Pages en production. Elle se contrôle sur une
  préversion : `curl -I https://railsbox-vault-app.pages.dev/cadre/vider.txt` doit montrer
  `clear-site-data`. Si l'en-tête manquait, le témoin ferait refuser l'ouverture : aucune fuite,
  mais aucune application neuve ne s'ouvrirait.

## Options écartées

- **Vider à chaque ouverture.** Plus simple, mais la personne perd ses brouillons et son état
  d'affichage à chaque fois.
- **Vider à la fermeture.** Un onglet fermé brusquement ne vide rien.
- **N'employer que l'en-tête, ou que le script.** Chacun laisse quelque chose (mesure).
- **Vider aussi, une fois, les coffres d'avant.** Possible, mais contraire à « ne rien faire perdre
  ».

### Ce que le propriétaire accepte

- Une personne qui **change** d'application perd ce que la précédente gardait dans ce navigateur.
  Les données du coffre, elles, ne sont pas touchées.
- Un coffre **restauré** perd ce que l'application gardait dans ce navigateur, même si c'est la même
  application.
- Les coffres **d'avant ce changement** ne sont pas vidés.
- Une application qui a besoin d'un **Worker partagé** perd cette fonction.
- Si le vidage échoue, **l'application ne s'ouvre pas**. Dans le pire cas, il faut relancer le
  navigateur.
