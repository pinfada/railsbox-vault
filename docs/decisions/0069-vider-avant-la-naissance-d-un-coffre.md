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
   n'efface rien.
4. **Un vidage manqué ne laisse aucun coffre.** Le Worker rend le verrou et refuse sous
   `VAULT_COQUILLE_STOCKAGE_APPLICATIF_NON_VIDE`. L'écran dit de fermer les autres onglets, de
   recharger la page et de recommencer, puis de relancer le navigateur.
5. **Un coffre déjà présent ne change rien.** Ni vidage, ni attente, ni requête de plus.
6. **Un navigateur qui ne dit pas s'il a un coffre garde l'ordre d'avant** : le cadre est créé au
   chargement. Si le stockage revient ensuite, ce cadre interdit le vidage : créer et restaurer sont
   refusés, et la page dit de recharger. Aucun coffre n'y naît sans vidage.

Il n'y a ni repère à retenir, ni identité d'application à comparer, ni cadre à retirer.

### Comment vider

La coquille encadre `/cadre/vidage.html`, publiée à l'adresse applicative, et lui transfère un port
neuf. La page demande `/cadre/vider.txt`, seule réponse qui porte
`Clear-Site-Data: "cache", "cookies", "storage"`, efface par script ce qui reste, puis **relit**.
Elle ne répond « vide » qu'après cette relecture. Un mécanisme qui ne se lit pas compte comme plein.
Chaque voie, seule, laisse quelque chose (mesures de #607).

Chromium ne montre pas l'en-tête à un script. La page pose donc un témoin avant la demande : s'il
est encore là après, elle répond « non ».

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
  sous Chromium ([ADR 0068](https://github.com/pinfada/railsbox-vault/pull/636)).
- **Deux applications ouvertes en même temps** ne sont pas séparées : la règle « une origine par
  application » (ADR 0018) ne change pas.

## Ce qui est prouvé, ce qui ne l'est pas

- **Constaté** sous Chromium et Firefox, cloisonnement du stockage remis (#615), coffre réel et
  machine virtuelle remplacée : un coffre neuf ne lit rien du précédent ; le même coffre retrouve
  tout ; l'onglet oublié ; le vidage manqué puis réessayé ; les gestes refusés ; le stockage muet
  puis revenu.
- **Constaté sous WebKit** : la page de vidage seule. Aucun coffre ne s'y ouvre, et ce WebKit n'est
  pas Safari.
- **Non établi** : Safari, et l'en-tête chez l'hébergeur.
  `curl -I https://railsbox-vault-app.pages.dev/cadre/vider.txt` doit montrer `clear-site-data`.
  S'il manquait, aucune fuite, mais aucun coffre ne se créerait.
- **Temps ajouté** à la création : 30 à 277 ms avec un seul onglet, 613 ms au pire, sur un bac à
  sable partagé. C'est un ordre de grandeur, pas une preuve de vitesse.

## Options écartées

- **Vider au chargement de la page.** Un onglet oublié l'empêche (0 vidage sur 12), et une simple
  visite effacerait les brouillons de qui vient restaurer.
- **Vider au démarrage de l'application** (#607). Il faut retenir à qui est le stockage.
- **Vider à chaque ouverture.** La personne perdrait ses brouillons à chaque fois.
