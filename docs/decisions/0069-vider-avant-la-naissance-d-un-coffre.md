# ADR 0069 — Vider l'adresse applicative avant la naissance d'un coffre

- Statut : **proposé** ; le propriétaire l'accepte à la fusion
- Date : 2027-01-01
- Issue : [#603](https://github.com/pinfada/railsbox-vault/issues/603) · Invariant :
  `SEC-ORIGIN-001`
- **Complète** l'[ADR 0018](0018-isolation-entre-applications.md),
  l'[ADR 0028](0028-coquille-de-produit-et-frontiere.md) (quand naît le cadre) et
  l'[ADR 0039](0039-sauvegarder-restaurer-revoquer-depuis-la-coquille.md) (la restauration).
- Mesures : le compte rendu de la PR #607, au commit `8b03aaa`
  ([effacement, moteur par moteur](https://github.com/pinfada/railsbox-vault/blob/8b03aaa27b0b4e3207eb765fb95db56295601de5/docs/mesures/2027-01-01-vidage-stockage-applicatif.md)),
  et
  [celles des deux onglets](https://github.com/pinfada/railsbox-vault/issues/603#issuecomment-8282778912).

## Contexte

Toutes les applications s'affichent à la même adresse. Le navigateur garde à cette adresse ce que
l'application y a écrit : `localStorage`, IndexedDB, caches, fichiers OPFS, cookies, Service Worker.
Quand le coffre disparaît et qu'un autre naît, la nouvelle application lit ce que la précédente a
laissé, et peut exécuter ce qu'elle a piégé.

Un coffre ne sert qu'une application : si l'adresse en propose une autre, le démarrage est déjà
refusé (`VAULT_COQUILLE_APPLICATION_ETRANGERE`). Changer d'application passe donc toujours par la
naissance d'un coffre, créé ou restauré. C'est le seul moment où il faut vider.

Une première version (#607) vidait au démarrage de l'application. Elle devait retenir à qui
appartenait le stockage, retirer un cadre déjà créé, et se tromper dans des cas de bord.

## Décision

1. **Sans coffre, la coquille ne crée aucun cadre.** L'étape 4 du cycle est inscrite « différée ».
   Le cadre naît dès qu'un coffre existe : au chargement s'il est déjà là, sinon juste après sa
   création ou sa restauration.
2. **Le vidage a lieu au geste, sous le verrou du volume.** Le Worker prend le verrou, constate de
   nouveau que la place est libre, puis demande à la page de vider. Il n'écrit la première donnée du
   coffre qu'après la réponse « vide ». Aucun autre onglet ne peut alors faire naître un coffre.
3. **Le vidage vient après tous les refus connus d'avance** : phrase trop faible, distribution
   refusée, fichier de sauvegarde abîmé, espace insuffisant, place déjà prise. Un geste refusé
   **avant le vidage** n'efface rien. Un geste qui échoue pendant ou après a pu effacer : la
   relecture peut trouver un reste alors que le script a déjà supprimé une partie des brouillons.
4. **Un vidage manqué ne laisse aucun coffre.** Le Worker rend le verrou et refuse sous
   `VAULT_COQUILLE_STOCKAGE_APPLICATIF_NON_VIDE`. L'écran dit de fermer les autres onglets, de
   recharger la page et de recommencer, puis de relancer le navigateur. Si c'est le site qui n'a pas
   servi la réponse attendue, le refus est `VAULT_COQUILLE_EFFACEMENT_NON_SERVI` : l'écran le dit,
   et demande seulement de réessayer plus tard.
5. **Un coffre déjà présent ne change rien.** Ni vidage, ni attente, ni requête de plus.
6. **Un navigateur qui ne dit pas s'il a un coffre garde l'ordre d'avant** : le cadre est créé au
   chargement. Si le stockage revient ensuite, ce cadre interdit le vidage : créer et restaurer sont
   refusés, et la page dit de recharger. Aucun coffre n'y naît sans vidage.

7. **Un onglet resté ouvert efface sa propre session.** Le `sessionStorage` appartient à un onglet :
   le vidage n'atteint que celui qui crée le coffre. Chaque naissance écrit donc un repère, une
   valeur aléatoire non secrète. Chaque onglet retient celui du coffre pour lequel il a été effacé.
   S'ils diffèrent, l'application n'obtient son port qu'après l'effacement.

Il n'y a ni identité d'application à comparer, ni cadre à retirer.

### Le repère, et l'onglet

- **Où.** Le repère est dans l'OPFS de la coquille, à côté du volume (`naissance-du-coffre`). Il
  n'entre ni dans le volume, ni dans une sauvegarde. Ce que l'onglet retient est dans le
  `sessionStorage` de la coquille, que l'application ne peut pas lire. `localStorage` reste écarté
  ([ADR 0040](0040-le-parcours-est-un-ordre-pas-une-decision.md)).
- **Quand.** Le repère s'écrit après le vidage et avant le coffre. S'il ne s'écrit pas, le coffre ne
  naît pas.
- **Qui efface.** Le document que la coquille encadre déjà. Il est à nous, et s'exécute avant toute
  application, dans le même onglet. Il efface, relit, puis s'annonce de nouveau. Sans cette annonce,
  il n'a pas de port, et rien ne s'affiche. Il n'y a ni page de plus, ni requête de plus.
- **Dans le doute, effacer.** Repère illisible, onglet qui ne retient rien : la session est effacée.
- **Si l'effacement échoue**, la page dit de fermer cet onglet et d'en ouvrir un autre.
- **« Précédent »** : une page gardée en mémoire se recharge
  ([ADR 0032](0032-les-fins-d-onglet-ce-que-le-moteur-livre.md)), donc compare de nouveau.

### Comment vider

La coquille encadre `/cadre/vidage.html`, publiée à l'adresse applicative, et lui transfère un port
neuf. La page demande `/cadre/vider.txt`, seule réponse qui porte `Clear-Site-Data: "cookies"`,
efface par script tout le reste, puis **relit**. Elle ne répond « vide » qu'après cette relecture.
Un mécanisme qui ne se lit pas compte comme plein. L'en-tête sert à ce qu'un script ne peut pas
énumérer : un cookie posé sur un chemin que seule l'application précédente connaît (#607).

Chromium ne montre pas l'en-tête à un script. La page pose donc des cookies témoins avant la
demande, et ils doivent avoir disparu **avant** l'effacement par script. Un en-tête servi sans
`"cookies"` est ainsi refusé. Le témoin cloisonné (`Partitioned`) peut rester, si un autre a disparu
: avec les réglages de cookies `0` et `4` de Firefox, la réponse ne l'efface pas, et l'exiger
rendait toute création impossible (20 refus sur 20). Si le navigateur n'admet aucun cookie dans ce
cadre (le WebKit mesuré), **rien n'est prouvé de l'en-tête** : on sait seulement que l'application,
dans le même cadre, ne peut ni poser ni lire un cookie. Si la personne autorise ensuite ces cookies,
un ancien cookie pourrait réapparaître.

### Ce qu'un lien extérieur peut détruire

La réponse est publique, et un hébergeur statique ne peut pas la conditionner. Mesuré avec le
cloisonnement du stockage actif, un essai par case, sur ce que l'application garde **dans le cadre
de la coquille** :

- **Avec les trois directives** (`"cache", "cookies", "storage"`), un lien ouvert depuis un autre
  site effaçait tout sous Chromium, sauf les cookies cloisonnés ; `localStorage` sous WebKit ; rien
  sous Firefox. Un cadre ou une image d'un autre site n'effaçait aucun stockage.
- **Avec `"cookies"` seul**, aucun stockage n'est effacé, sur les trois moteurs. Il reste une perte,
  sous Chromium : les cookies **non cloisonnés**, par un lien, un cadre ou une image. Au pire,
  l'application redemande une connexion. Les cookies cloisonnés (`Partitioned`) restent.

C'est pourquoi l'en-tête n'a qu'une directive. Le coffre, ses codes et la réserve sont à l'adresse
de la coquille, qui n'est jamais visée : une épreuve compare leurs octets avant et après.

La coquille ne porte jamais cet en-tête, qui effacerait le coffre. La règle de publication le refuse
partout ailleurs que sur ce chemin, et un lien `?document-applicatif=` ne peut pas le faire charger.

La coquille attend 15 secondes au plus : la page peut ne jamais répondre si un autre onglet tient
l'application, ou si Firefox fige l'adresse.

## Conséquences

- **Restaurer efface les brouillons** que l'application gardait dans ce navigateur, même si c'est la
  même application. L'écran de restauration le dit.
- **Un onglet oublié sur l'accueil ne bloque rien** : il n'a pas de cadre. Un onglet ouvert avant la
  mise à jour en a un : il faut le fermer ou le recharger.
- **Une passkey créée avant un vidage manqué** reste dans le gestionnaire de la personne. Le nouvel
  essai en crée une autre.

## Limites

- **Un coffre créé avant ce changement n'est pas vidé.** Son application peut encore lire ce qu'une
  application antérieure a laissé dans ce navigateur. Cela cesse au coffre suivant.
- **Un Worker partagé lancé avant la mise à jour** qui les refuse peut réécrire après le vidage,
  sous Chromium ([ADR 0068](0068-refuser-les-workers-partages.md)).
- **Une session est effacée une fois de trop** à la première ouverture, dans chaque onglet, d'un
  coffre créé avant ce changement : rien ne distingue un onglet neuf d'un onglet qui a déjà servi.
- **Un cookie cloisonné posé sur un chemin inconnu survit** avec les réglages de cookies `0` et `4`
  de Firefox. L'application suivante peut le lire à ce même chemin. Avec le réglage par défaut
  (`5`), il est effacé.
- **Un onglet que le navigateur restaure après un plantage** n'a pas été éprouvé. La règle suppose
  que les deux `sessionStorage` reviennent du même instant.
- **Deux applications ouvertes en même temps** ne sont pas séparées : la règle « une origine par
  application » (ADR 0018) ne change pas.

## Ce qui est prouvé, ce qui ne l'est pas

- **Constaté** sous Chromium et Firefox, cloisonnement du stockage remis (#615), coffre réel et
  machine virtuelle remplacée : un coffre neuf ne lit rien du précédent ; le même coffre retrouve
  tout ; l'onglet laissé ouvert, qui ne rend pas à B la session de A ; la session gardée par le même
  coffre ; l'effacement manqué ; B qui ne naît pas tant que le cadre de A est affiché ; l'onglet
  oublié ; le vidage manqué puis réessayé ; les gestes refusés ; le stockage muet puis revenu.
- **Constaté sous WebKit** : la page de vidage seule. Aucun coffre ne s'y ouvre, et ce WebKit n'est
  pas Safari.
- **Constaté sous Chromium seul** : l'onglet dupliqué. Sous Firefox, la copie ouverte par l'épreuve
  arrive sans la session de l'application : « Dupliquer l'onglet » n'y est pas éprouvé.
- **Non établi** : Safari, et l'en-tête chez l'hébergeur.
  `curl -sI https://<préversion applicative>/cadre/vider.txt` doit montrer
  `clear-site-data: "cookies"`, et **ni** `"cache"`, **ni** `"storage"`. Sans `"cookies"`, aucun
  coffre ne se créerait là où un cadre admet des cookies. Avec `"storage"`, un lien extérieur
  effacerait des brouillons. Contrôle décrit dans la
  [politique de publication](../release-policy.md).
- **Temps ajouté** à la création : 30 à 277 ms avec un seul onglet, 613 ms au pire, sur un bac à
  sable partagé. C'est un ordre de grandeur, pas une preuve de vitesse.

## Options écartées

- **Les trois directives dans l'en-tête.** Un lien extérieur effacerait les brouillons, et le script
  efface déjà tout ce que `"storage"` effaçait.
- **Refuser le chemin dans le Service Worker du cadre.** Une visite directe a son propre stockage,
  donc pas ce Service Worker : il ne la voit pas.
- **Vider au chargement de la page.** Un onglet oublié l'empêche (0 vidage sur 12), et une simple
  visite effacerait les brouillons de qui vient restaurer.
- **Vider au démarrage de l'application** (#607). Il faut retenir à qui est le stockage.
- **Rendre `"storage"` à l'en-tête**, pour atteindre les autres onglets. WebKit n'y efface pas leur
  session, Firefox n'est pas mesuré, et un lien extérieur effacerait de nouveau les brouillons.
- **Rappeler la page de vidage à l'ouverture.** Elle ne se charge pas si un autre onglet tient
  l'application, et tout onglet neuf l'attendrait.
- **Vider à chaque ouverture.** La personne perdrait ses brouillons à chaque fois.
