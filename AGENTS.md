# Consignes pour les agents

Ces règles s'appliquent à tout agent qui travaille sur ce dépôt, quel que soit le modèle ou l'outil
qui le lance.

## Cap

- Le MVP passe avant la version cible (décision du propriétaire, 1er janvier 2027). La personne
  utilise son application sans avoir l'impression d'être sur RailsBox Vault, et trois
  fonctionnalités marchent en toute sécurité et sans bug fonctionnel : ouvrir une application
  extérieure et la rouvrir ; y mettre de vraies données ; sauvegarder et restaurer sans rien
  comprendre au format.
- Une tâche ne démarre que si elle fait avancer l'une de ces trois fonctionnalités. Le temps
  d'ouverture (les 60 secondes) et le design viennent après le MVP. Le reste attend.
- Une seule piste à la fois sur le chemin critique. Jamais deux agents sur les mêmes fichiers.
- Réserver le numéro d'un ADR avant de l'écrire.
- La mesure d'avancement est le test de bout en bout du scénario, pas le nombre de PR.

## Prendre un ticket

La file de travail est l'issue #446, épinglée. Elle est ordonnée de haut en bas. GitHub est la seule
mémoire du projet : ce qui n'est écrit ni dans une issue, ni dans une PR, ni dans le dépôt n'existe
pas pour la session suivante.

- Lire la file, et prendre le premier ticket libre. Ne pas en choisir un autre, ne pas en inventer.
- Libre : `status:ready`, sans `status:blocked`, sans `status:pris`.
- Prendre : poser `status:pris`, s'assigner, et commenter « Pris par <outil, modèle, fil> le <date>
  ». Relire ensuite l'issue : si un autre commentaire « Pris » précède le sien, se retirer et
  prendre le suivant. Tous les agents écrivent sous le même compte : c'est le commentaire qui dit
  qui travaille.
- Ouvrir aussitôt une PR en brouillon qui ferme l'issue. Un ticket, une branche, une PR.
- Ne pas prendre un ticket dont le territoire (les fichiers notés dans la file) recoupe celui d'un
  ticket déjà pris.
- Un ticket pris sans commit depuis 48 heures redevient libre. Celui qui le reprend le dit en
  commentaire et repart de la branche existante.
- Un défaut découvert en route devient une nouvelle issue. Il n'élargit pas le ticket en cours.
- En quittant un ticket, fini ou non, laisser sur l'issue un passage de relais en quatre lignes :
  branche et PR, dernière commande jouée, son résultat, prochain résultat attendu. Retirer
  `status:pris` si le ticket n'est pas fini.
- Changer l'ordre de la file revient au propriétaire.

## Créer un ticket

Le propriétaire lit [le tableau du projet](https://github.com/users/pinfada/projects/2) pour juger
de l'avancement. Un ticket non classé y apparaît en vrac et donne l'image d'un projet sans feuille
de route.

- Dès sa création, un ticket porte un jalon, un libellé `lot:*`, un libellé `area:*` et un type
  (`bug`, `enhancement`, `documentation` ou `type:spike`).
- Le jalon dit quelle étape de la vision le ticket fait avancer : `5b` le parcours et une
  application extérieure, `5c` la coquille authentifiée, `5d` les 60 secondes, `7` les applications
  tierces, `6` les échanges chiffrés. `S` reçoit la stabilité et l'outillage. Si aucun jalon ne
  convient, le dire dans le ticket : en créer un revient au propriétaire.
- Dans le tableau, renseigner Lot, Statut et Priorité. Le Lot suit le libellé `lot:*`. Le Statut
  reste « À trier » tant que le propriétaire n'a pas placé le ticket dans la file ; il devient «
  Bloquée » quand le ticket attend une décision ou un autre ticket.
- Ne pas poser `status:ready` soi-même : cela place le ticket dans la file, ce qui revient au
  propriétaire.
- Un outil qui n'a pas accès au tableau le dit en commentaire sur le ticket, avec le lot et la
  priorité qu'il propose.

## Fils courts

- Un fil par lot. Quand le lot est livré ou abandonné, écrire l'état dans le suivi du projet (issue
  ou fichier de suivi), puis archiver le fil.
- Un fil qui coordonne ne garde pas l'historique en mémoire : il relit le suivi. Au-delà d'environ
  150 000 tokens de contexte, passer le relais à un fil neuf avec un résumé d'une page.
- Un relecteur est un fil neuf par PR. Il reçoit le diff, le brief et la plage de commits, pas
  l'historique.

## Validation à chaque évolution

- Lire `npm run test:plan` avant de coder. Conserver une preuve rouge et commencer par le scénario
  qui échoue. Pendant le développement, lancer `npm run test:watch` ou `npm run test:t0`.
- Avant de publier, jouer `npm run test:t1`. Si le plan demande le MVP court, le jouer sur une image
  vérifiée ou contrôler le job court de la PR. Ne pas annoncer neuf cycles sur un seul passage.
- Suivre T2 dès le premier échec. Consulter le résumé, la chronologie et les traces. Consigner la
  cause et la correction dans `tools/strategie/incidents.json` quand le défaut est intermittent.
- Attendre le T3 requis par le plan sur le dernier commit avant fusion. Une exécution partielle ou
  annulée ne vaut pas qualification. Conserver les deux contrôles obligatoires et la revue
  indépendante. Voir [la stratégie et les commandes](docs/testing.md#boucle-de-validation).

## Attendre sans consommer

- Pour attendre la CI, utiliser l'attente de CI de l'outil d'orchestration quand elle existe, sinon
  `gh pr checks --watch` dans la même commande. Ne pas se réveiller à intervalle fixe pour «
  poursuivre ».
- Ne jamais terminer un tour en annonçant « je reprends après la tâche en arrière-plan » : attendre
  la fin dans le même tour, ou programmer un seul réveil daté.
- En fin de lot : arrêter serveurs, navigateurs et tâches en arrière-plan, et ne laisser aucun
  message en file.

## Travail lourd hors du bac à sable

- Campagnes de mutation, couverture complète, Playwright sur tous les navigateurs : les lancer dans
  la CI GitHub du dépôt et lire le résultat. Dans le bac à sable, se limiter aux tests du lot en
  cours.
- Les mesures de vitesse (démarrage à froid, etc.) ne valent que sur une machine calme. Une mesure
  prise dans un bac à sable partagé n'est pas une preuve.

## Choix du modèle

- Le modèle qui code ne relit pas son propre travail : la relecture va à un autre fournisseur.
- Prendre le palier le moins cher qui suffit. Réserver l'effort maximal aux décisions de format, de
  cryptographie, de frontière de confiance et de récupération.
- Si un fournisseur est à sa limite, le dire dans le suivi et s'arrêter proprement plutôt que de
  rester en attente.

## Relecture

Le propriétaire doit voir dans le tableau où en est chaque relecture, sans ouvrir la PR. Tous les
agents écrivent sous le même compte : GitHub n'enregistre donc aucune revue officielle, et seuls les
libellés et le Statut le disent.

- Quand une PR part en relecture, poser `relecture:en-cours` sur la PR et passer son ticket à « En
  revue » dans le tableau.
- Le relecteur écrit son verdict en commentaire sur la PR : « Relecture indépendante (outil,
  modèle), commit `<sha>` », puis les constats bloquants ou l'approbation. Il remplace le libellé
  par `relecture:refusée` ou `relecture:approuvée`. Une PR ne porte qu'un libellé `relecture:*` à la
  fois.
- Un refus remet le ticket à « En cours ». Une approbation le passe à « Recette QA » : la PR attend
  la CI, l'accord du propriétaire s'il est requis, puis la fusion.
- Un commit poussé après l'approbation la périme : celui qui pousse remet `relecture:en-cours` sur
  la PR et « En revue » sur le ticket, jusqu'à ce que le relecteur confirme le dernier commit.
- Une relecture coupée par le filtre d'un fournisseur ne vaut ni approbation ni refus : laisser
  `relecture:en-cours`.
- Sans droit sur le tableau, l'agent consigne le Statut à poser dans le suivi (#446).

## Fusion

- Aucune fusion sans CI requise verte et relecture approuvée par un autre fournisseur.
- Les ADR de format, de cryptographie, de frontière ou de récupération demandent l'accord du
  propriétaire.
