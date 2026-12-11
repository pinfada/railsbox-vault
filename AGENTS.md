# Consignes pour les agents

Ces règles s'appliquent à tout agent qui travaille sur ce dépôt, quel que soit le modèle ou l'outil
qui le lance.

## Cap

- Une tâche ne démarre que si elle fait avancer une étape du parcours de bout en bout (« Ouvrir dans
  un coffre », application utilisable en moins de 60 secondes). Le reste attend.
- Une seule piste à la fois sur le chemin critique. Jamais deux agents sur les mêmes fichiers.
- Réserver le numéro d'un ADR avant de l'écrire.
- La mesure d'avancement est le test de bout en bout du scénario, pas le nombre de PR.

## Fils courts

- Un fil par lot. Quand le lot est livré ou abandonné, écrire l'état dans le suivi du projet (issue
  ou fichier de suivi), puis archiver le fil.
- Un fil qui coordonne ne garde pas l'historique en mémoire : il relit le suivi. Au-delà d'environ
  150 000 tokens de contexte, passer le relais à un fil neuf avec un résumé d'une page.
- Un relecteur est un fil neuf par PR. Il reçoit le diff, le brief et la plage de commits, pas
  l'historique.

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

## Fusion

- Aucune fusion sans CI requise verte et relecture approuvée par un autre fournisseur.
- Les ADR de format, de cryptographie, de frontière ou de récupération demandent l'accord du
  propriétaire.
